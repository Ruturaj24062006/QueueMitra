import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as location from 'aws-cdk-lib/aws-location';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';

export interface QueueMitraStackProps extends cdk.StackProps {
  environmentName?: 'dev' | 'prod';
  allowedOrigins?: string[];
}

export class QueueMitraStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly lambdaSecurityGroup: ec2.SecurityGroup;
  public readonly rdsSecurityGroup: ec2.SecurityGroup;
  public readonly secretsManagerEndpointSecurityGroup: ec2.SecurityGroup;
  public readonly secretsManagerVpcEndpoint: ec2.InterfaceVpcEndpoint;
  public readonly cognitoIdpEndpointSecurityGroup?: ec2.SecurityGroup;
  public readonly cognitoIdpVpcEndpoint?: ec2.InterfaceVpcEndpoint;
  public readonly databaseLambdaVpcConfig: {
    vpc: ec2.IVpc;
    vpcSubnets: ec2.SubnetSelection;
    securityGroups: ec2.ISecurityGroup[];
  };
  public readonly database: rds.DatabaseInstance;
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly httpApi: apigwv2.HttpApi;
  public readonly healthCheckFunction: lambda.Function;
  public readonly accountFunction: lambda.Function;
  public readonly officerFunction: lambda.Function;
  public readonly adminFunction: lambda.Function;
  public readonly publicFunction: lambda.Function;
  public readonly citizenFunction: lambda.Function;
  public readonly weatherFunction: lambda.Function;
  public readonly cognitoAdminFunction: lambda.Function;
  public readonly noShowFunction: lambda.Function;
  public readonly jobsFunction: lambda.Function;
  public readonly noShowGraceStateMachine: sfn.StateMachine;
  public readonly eventBus: events.EventBus;
  public readonly notificationsTopic: sns.Topic;
  public readonly routeCalculator: location.CfnRouteCalculator;
  public readonly amplifyApp: amplify.CfnApp;

  constructor(scope: Construct, id: string, props?: QueueMitraStackProps) {
    super(scope, id, props);

    const envName = props?.environmentName ?? 'dev';
    const isProd = envName === 'prod';

    // 1. Amazon VPC (2 AZs, private isolated subnets for RDS, 0 NAT Gateways to avoid ~$32/mo idle cost)
    this.vpc = new ec2.Vpc(this, 'QueueMitraVpc', {
      vpcName: `queuemitra-${envName}-vpc`,
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
        {
          name: 'PrivateDb',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });

    // 2. Security Groups (RDS accepts port 5432 only from backend Lambda security group)
    this.lambdaSecurityGroup = new ec2.SecurityGroup(this, 'LambdaSecurityGroup', {
      vpc: this.vpc,
      securityGroupName: `queuemitra-${envName}-lambda-sg`,
      description: 'Security group for QueueMitra backend Lambda functions accessing RDS',
      allowAllOutbound: true,
    });

    this.rdsSecurityGroup = new ec2.SecurityGroup(this, 'RdsSecurityGroup', {
      vpc: this.vpc,
      securityGroupName: `queuemitra-${envName}-rds-sg`,
      description: 'Security group for QueueMitra PostgreSQL RDS instance',
      allowAllOutbound: false,
    });

    this.rdsSecurityGroup.addIngressRule(
      this.lambdaSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow PostgreSQL connections from backend Lambda security group only'
    );

    // Secrets Manager Interface VPC Endpoint (allows VPC Lambdas to fetch DB credentials without a NAT Gateway)
    this.secretsManagerEndpointSecurityGroup = new ec2.SecurityGroup(
      this,
      'SecretsManagerEndpointSecurityGroup',
      {
        vpc: this.vpc,
        securityGroupName: `queuemitra-${envName}-secretsmanager-vpce-sg`,
        description: 'Security group for Secrets Manager Interface VPC Endpoint',
        allowAllOutbound: false,
      }
    );

    this.secretsManagerEndpointSecurityGroup.addIngressRule(
      this.lambdaSecurityGroup,
      ec2.Port.tcp(443),
      'Allow HTTPS (443) to Secrets Manager endpoint from backend Lambda security group only'
    );

    this.secretsManagerVpcEndpoint = new ec2.InterfaceVpcEndpoint(
      this,
      'SecretsManagerVpcEndpoint',
      {
        vpc: this.vpc,
        service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
        // Dev cost optimization: 1 AZ/ENI (~$9.36/mo); Prod uses both AZs for HA
        subnets: isProd
          ? { subnetType: ec2.SubnetType.PRIVATE_ISOLATED }
          : { subnets: [this.vpc.isolatedSubnets[0]] },
        securityGroups: [this.secretsManagerEndpointSecurityGroup],
        privateDnsEnabled: true,
        open: false,
      }
    );

    // Cognito IDP Interface VPC Endpoint only in production (dev routes Cognito APIs via non-VPC CognitoAdminFunction to save ~$18.72/mo)
    if (isProd) {
      this.cognitoIdpEndpointSecurityGroup = new ec2.SecurityGroup(
        this,
        'CognitoIdpEndpointSecurityGroup',
        {
          vpc: this.vpc,
          securityGroupName: `queuemitra-${envName}-cognito-idp-vpce-sg`,
          description: 'Security group for Cognito IDP Interface VPC Endpoint',
          allowAllOutbound: false,
        }
      );

      this.cognitoIdpEndpointSecurityGroup.addIngressRule(
        this.lambdaSecurityGroup,
        ec2.Port.tcp(443),
        'Allow HTTPS (443) to Cognito IDP endpoint from backend Lambda security group only'
      );

      this.cognitoIdpVpcEndpoint = new ec2.InterfaceVpcEndpoint(
        this,
        'CognitoIdpVpcEndpoint',
        {
          vpc: this.vpc,
          service: new ec2.InterfaceVpcEndpointAwsService('cognito-idp'),
          subnets: {
            subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          },
          securityGroups: [this.cognitoIdpEndpointSecurityGroup],
          privateDnsEnabled: true,
          open: false,
        }
      );
    }

    // Shared VPC configuration for future database-connected Lambda functions
    this.databaseLambdaVpcConfig = {
      vpc: this.vpc,
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      },
      securityGroups: [this.lambdaSecurityGroup],
    };

    // 3. Amazon RDS PostgreSQL with Secrets Manager auto-generated credentials
    const dbCredentials = rds.Credentials.fromGeneratedSecret('queuemitra_admin', {
      secretName: `queuemitra/${envName}/db-credentials`,
    });

    this.database = new rds.DatabaseInstance(this, 'QueueMitraDatabase', {
      instanceIdentifier: `queuemitra-${envName}-postgres`,
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_16,
      }),
      databaseName: 'queuemitra',
      credentials: dbCredentials,
      vpc: this.vpc,
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      },
      securityGroups: [this.rdsSecurityGroup],
      publiclyAccessible: false,
      port: 5432,
      instanceType: isProd
        ? ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.SMALL)
        : ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      allocatedStorage: 20,
      maxAllocatedStorage: isProd ? 100 : 30,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      multiAz: false,
      backupRetention: cdk.Duration.days(isProd ? 7 : 1),
      deletionProtection: isProd,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      monitoringInterval: cdk.Duration.seconds(0),
      cloudwatchLogsExports: ['postgresql'],
      cloudwatchLogsRetention: isProd
        ? logs.RetentionDays.ONE_MONTH
        : logs.RetentionDays.ONE_WEEK,
    });

    // 4. Amazon Cognito User Pool, App Client, and RBAC Groups
    this.userPool = new cognito.UserPool(this, 'QueueMitraUserPool', {
      userPoolName: `queuemitra-${envName}-users`,
      selfSignUpEnabled: true,
      signInAliases: {
        email: true,
      },
      autoVerify: {
        email: true,
      },
      standardAttributes: {
        email: { required: true, mutable: true },
        fullname: { required: true, mutable: true },
        phoneNumber: { required: false, mutable: true },
      },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    this.userPoolClient = this.userPool.addClient('QueueMitraWebClient', {
      userPoolClientName: `queuemitra-${envName}-web-client`,
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
      generateSecret: false,
      preventUserExistenceErrors: true,
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
    });

    new cognito.CfnUserPoolGroup(this, 'AdminGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'ADMIN',
      description: 'QueueMitra platform administrators (controlled assignment only)',
      precedence: 1,
    });

    new cognito.CfnUserPoolGroup(this, 'OfficerGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'OFFICER',
      description: 'Public service facility officers managing queues and counters',
      precedence: 2,
    });

    new cognito.CfnUserPoolGroup(this, 'CitizenGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'CITIZEN',
      description: 'Citizens discovering facilities and booking digital tokens',
      precedence: 3,
    });

    // 5. AWS Lambda — Health Check Function (Node.js 22, CloudWatch Logs)
    const healthLogGroup = new logs.LogGroup(this, 'HealthCheckLogGroup', {
      logGroupName: `/aws/lambda/queuemitra-${envName}-health`,
      retention: isProd ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const repoRoot = path.join(__dirname, '../..');
    const backendRoot = path.join(repoRoot, 'backend');
    const depsLockFilePath = path.join(repoRoot, 'package-lock.json');
    const certFilePath = path.join(backendRoot, 'certs/rds-global-bundle.pem').replace(/\\/g, '/');

    const baseBundling: nodejs.BundlingOptions = {
      format: nodejs.OutputFormat.CJS,
      target: 'node22',
      minify: true,
      sourceMap: false,
      externalModules: ['pg-native'],
    };

    const dbBundling: nodejs.BundlingOptions = {
      ...baseBundling,
      commandHooks: {
        beforeBundling: () => [],
        beforeInstall: () => [],
        afterBundling: (_inputDir: string, outputDir: string) => {
          const destDir = path.join(outputDir, 'certs').replace(/\\/g, '/');
          const destFile = path.join(destDir, 'rds-global-bundle.pem').replace(/\\/g, '/');
          return [
            `node -e "const fs=require('fs');fs.mkdirSync('${destDir}',{recursive:true});fs.copyFileSync('${certFilePath}','${destFile}');"`,
          ];
        },
      },
    };

    this.healthCheckFunction = new nodejs.NodejsFunction(this, 'HealthCheckFunction', {
      functionName: `queuemitra-${envName}-health`,
      runtime: lambda.Runtime.NODEJS_22_X,
      projectRoot: repoRoot,
      depsLockFilePath,
      entry: path.join(backendRoot, 'src/handlers/health.ts'),
      handler: 'handler',
      bundling: baseBundling,
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      logGroup: healthLogGroup,
      environment: {
        NODE_ENV: isProd ? 'production' : 'development',
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      },
    });

    // 6. Amazon API Gateway HTTP API + Cognito JWT Authorizer
    const contextOriginsRaw = this.node.tryGetContext('allowedOrigins') as string | undefined;
    const contextOrigins = contextOriginsRaw
      ? contextOriginsRaw
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean)
      : undefined;

    const corsOrigins = isProd ? (props?.allowedOrigins ?? contextOrigins) : ['http://localhost:5173'];

    if (isProd) {
      if (!corsOrigins || corsOrigins.length === 0) {
        throw new Error(
          'Production deployment requires explicit allowedOrigins via stack props or `-c allowedOrigins=https://your-domain`.'
        );
      }
      for (const origin of corsOrigins) {
        const lower = origin.toLowerCase();
        if (
          !lower.startsWith('https://') ||
          lower.includes('localhost') ||
          lower.includes('127.0.0.1') ||
          lower.includes('example.com')
        ) {
          throw new Error(
            `Invalid production CORS origin "${origin}": must be a non-placeholder https:// domain.`
          );
        }
      }
    }

    this.httpApi = new apigwv2.HttpApi(this, 'QueueMitraHttpApi', {
      apiName: `queuemitra-${envName}-http-api`,
      description: 'QueueMitra HTTP API',
      corsPreflight: {
        allowOrigins: corsOrigins,
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.PATCH,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Content-Type', 'Authorization'],
        maxAge: cdk.Duration.hours(1),
      },
    });

    // Prepared JWT authorizer for protected routes
    const jwtAuthorizer = new HttpUserPoolAuthorizer(
      'QueueMitraJwtAuthorizer',
      this.userPool,
      {
        userPoolClients: [this.userPoolClient],
        authorizerName: `queuemitra-${envName}-cognito-jwt`,
      }
    );

    this.httpApi.addRoutes({
      path: '/health',
      methods: [apigwv2.HttpMethod.GET],
      integration: new HttpLambdaIntegration('HealthCheckIntegration', this.healthCheckFunction),
    });

    // Account, Officer, and Admin Lambda Functions (VPC-attached for RDS & Secrets Manager VPCE access)
    const commonDbEnv: Record<string, string> = {
      NODE_ENV: isProd ? 'production' : 'development',
      AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      DATABASE_SECRET_ARN: this.database.secret?.secretArn ?? '',
      COGNITO_USER_POOL_ID: this.userPool.userPoolId,
      COGNITO_CLIENT_ID: this.userPoolClient.userPoolClientId,
    };

    const internalSyncSecret = new secretsmanager.Secret(this, 'InternalSyncSecret', {
      secretName: `queuemitra-${envName}-internal-cognito-sync`,
      description: 'HMAC signing key for AdminFunction -> CognitoAdminFunction authorization tickets',
      generateSecretString: {
        passwordLength: 48,
        excludePunctuation: true,
      },
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const createApiLambda = (
      idPrefix: string,
      nameSuffix: string,
      entryRelativePath: string,
      timeout: cdk.Duration = cdk.Duration.seconds(15)
    ) => {
      const logGroup = new logs.LogGroup(this, `${idPrefix}LogGroup`, {
        logGroupName: `/aws/lambda/queuemitra-${envName}-${nameSuffix}`,
        retention: isProd ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });

      const fn = new nodejs.NodejsFunction(this, `${idPrefix}Function`, {
        functionName: `queuemitra-${envName}-${nameSuffix}`,
        runtime: lambda.Runtime.NODEJS_22_X,
        projectRoot: repoRoot,
        depsLockFilePath,
        entry: path.join(backendRoot, entryRelativePath),
        handler: 'handler',
        bundling: dbBundling,
        timeout,
        memorySize: 256,
        logGroup,
        vpc: this.databaseLambdaVpcConfig.vpc,
        vpcSubnets: this.databaseLambdaVpcConfig.vpcSubnets,
        securityGroups: this.databaseLambdaVpcConfig.securityGroups,
        environment: {
          ...commonDbEnv,
          DATABASE_SSL_CA_PATH: '/var/task/certs/rds-global-bundle.pem',
        },
      });

      this.database.secret?.grantRead(fn);
      return fn;
    };

    const migrationsSourceDir = path.join(backendRoot, 'migrations').replace(/\\/g, '/');
    const migrationBundling: nodejs.BundlingOptions = {
      ...baseBundling,
      commandHooks: {
        beforeBundling: () => [],
        beforeInstall: () => [],
        afterBundling: (_inputDir: string, outputDir: string) => {
          const certsDir = path.join(outputDir, 'certs').replace(/\\/g, '/');
          const certsFile = path.join(certsDir, 'rds-global-bundle.pem').replace(/\\/g, '/');
          const migrationsDestDir = path.join(outputDir, 'migrations').replace(/\\/g, '/');
          return [
            `node -e "const fs=require('fs'),path=require('path');fs.mkdirSync('${certsDir}',{recursive:true});fs.copyFileSync('${certFilePath}','${certsFile}');fs.mkdirSync('${migrationsDestDir}',{recursive:true});for(const f of fs.readdirSync('${migrationsSourceDir}')){if(f.endsWith('.sql'))fs.copyFileSync(path.join('${migrationsSourceDir}',f),path.join('${migrationsDestDir}',f));}"`,
          ];
        },
      },
    };

    // Temporary one-time in-VPC Lambda for applying SQL migrations 001-006 (remove after migration)
    const tempMigrationLogGroup = new logs.LogGroup(this, 'TempDatabaseMigrationLogGroup', {
      logGroupName: `/aws/lambda/queuemitra-${envName}-temp-db-migration`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const tempMigrationFunction = new nodejs.NodejsFunction(this, 'TempDatabaseMigrationFunction', {
      functionName: `queuemitra-${envName}-temp-db-migration`,
      description: 'TEMPORARY: One-time in-VPC PostgreSQL migration runner (remove after migrations 001-006)',
      runtime: lambda.Runtime.NODEJS_22_X,
      projectRoot: repoRoot,
      depsLockFilePath,
      entry: path.join(backendRoot, 'src/handlers/migration.ts'),
      handler: 'handler',
      bundling: migrationBundling,
      timeout: cdk.Duration.minutes(2),
      memorySize: 256,
      logGroup: tempMigrationLogGroup,
      vpc: this.databaseLambdaVpcConfig.vpc,
      vpcSubnets: this.databaseLambdaVpcConfig.vpcSubnets,
      securityGroups: this.databaseLambdaVpcConfig.securityGroups,
      environment: {
        NODE_ENV: isProd ? 'production' : 'development',
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
        DATABASE_SECRET_ARN: this.database.secret?.secretArn ?? '',
        DATABASE_SSL_CA_PATH: '/var/task/certs/rds-global-bundle.pem',
        MIGRATIONS_DIR: '/var/task/migrations',
      },
    });

    if (this.database.secret) {
      tempMigrationFunction.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['secretsmanager:GetSecretValue'],
          resources: [this.database.secret.secretArn],
        })
      );
    }

    // Temporary one-time in-VPC Lambda for bootstrapping the first ADMIN user in PostgreSQL (remove after bootstrap)
    const tempAdminBootstrapLogGroup = new logs.LogGroup(this, 'TempAdminBootstrapLogGroup', {
      logGroupName: `/aws/lambda/queuemitra-${envName}-temp-admin-bootstrap`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const tempAdminBootstrapFunction = new nodejs.NodejsFunction(
      this,
      'TempAdminBootstrapFunction',
      {
        functionName: `queuemitra-${envName}-temp-admin-bootstrap`,
        description:
          'TEMPORARY: One-time in-VPC PostgreSQL initial ADMIN bootstrap runner (remove after bootstrap)',
        runtime: lambda.Runtime.NODEJS_22_X,
        projectRoot: repoRoot,
        depsLockFilePath,
        entry: path.join(backendRoot, 'src/handlers/bootstrapAdmin.ts'),
        handler: 'handler',
        bundling: dbBundling,
        timeout: cdk.Duration.minutes(2),
        memorySize: 256,
        logGroup: tempAdminBootstrapLogGroup,
        vpc: this.databaseLambdaVpcConfig.vpc,
        vpcSubnets: this.databaseLambdaVpcConfig.vpcSubnets,
        securityGroups: this.databaseLambdaVpcConfig.securityGroups,
        environment: {
          NODE_ENV: isProd ? 'production' : 'development',
          AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
          DATABASE_SECRET_ARN: this.database.secret?.secretArn ?? '',
          DATABASE_SSL_CA_PATH: '/var/task/certs/rds-global-bundle.pem',
        },
      }
    );

    if (this.database.secret) {
      tempAdminBootstrapFunction.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['secretsmanager:GetSecretValue'],
          resources: [this.database.secret.secretArn],
        })
      );
    }

    this.accountFunction = createApiLambda('Account', 'account', 'src/handlers/account.ts');
    this.accountFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['cognito-idp:AdminAddUserToGroup'],
        resources: [this.userPool.userPoolArn],
      })
    );

    this.officerFunction = createApiLambda('Officer', 'officer', 'src/handlers/officer.ts');
    this.adminFunction = createApiLambda('Admin', 'admin', 'src/handlers/admin.ts');
    // AdminFunction runs inside PRIVATE_ISOLATED subnets (0 NAT); Cognito group sync is handled by non-VPC CognitoAdminFunction.
    this.adminFunction.addEnvironment('SKIP_IN_VPC_COGNITO', 'true');
    this.adminFunction.addEnvironment('INTERNAL_SYNC_SECRET_ARN', internalSyncSecret.secretArn);
    internalSyncSecret.grantRead(this.adminFunction);

    this.publicFunction = createApiLambda('Public', 'public', 'src/handlers/public.ts');
    this.citizenFunction = createApiLambda('Citizen', 'citizen', 'src/handlers/citizen.ts');
    this.noShowFunction = createApiLambda('NoShow', 'noshow', 'src/handlers/noshow.ts');
    this.jobsFunction = createApiLambda(
      'Jobs',
      'jobs',
      'src/handlers/jobs.ts',
      cdk.Duration.seconds(30)
    );

    const accountIntegration = new HttpLambdaIntegration(
      'AccountIntegration',
      this.accountFunction
    );
    const officerIntegration = new HttpLambdaIntegration(
      'OfficerIntegration',
      this.officerFunction
    );
    const adminIntegration = new HttpLambdaIntegration('AdminIntegration', this.adminFunction);
    const publicIntegration = new HttpLambdaIntegration('PublicIntegration', this.publicFunction);
    const citizenIntegration = new HttpLambdaIntegration(
      'CitizenIntegration',
      this.citizenFunction
    );

    // Dedicated Weather & Location Lambda (NOT attached to the isolated DB VPC so it can reach Open-Meteo & Amazon Location over HTTPS without NAT Gateway)
    this.routeCalculator = new location.CfnRouteCalculator(this, 'QueueMitraRouteCalculator', {
      calculatorName: `queuemitra-${envName}-route-calculator`,
      dataSource: 'Esri',
      pricingPlan: 'RequestBasedUsage',
      description: 'QueueMitra citizen-to-facility winter travel time calculator',
    });

    const weatherLogGroup = new logs.LogGroup(this, 'WeatherLogGroup', {
      logGroupName: `/aws/lambda/queuemitra-${envName}-weather`,
      retention: isProd ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.weatherFunction = new nodejs.NodejsFunction(this, 'WeatherFunction', {
      functionName: `queuemitra-${envName}-weather`,
      runtime: lambda.Runtime.NODEJS_22_X,
      projectRoot: repoRoot,
      depsLockFilePath,
      entry: path.join(backendRoot, 'src/handlers/weather.ts'),
      handler: 'handler',
      bundling: baseBundling,
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      logGroup: weatherLogGroup,
      environment: {
        NODE_ENV: isProd ? 'production' : 'development',
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
        LOCATION_ROUTE_CALCULATOR_NAME: this.routeCalculator.calculatorName,
      },
    });
    this.weatherFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['geo:CalculateRoute'],
        resources: [this.routeCalculator.attrArn],
      })
    );

    const weatherIntegration = new HttpLambdaIntegration(
      'WeatherIntegration',
      this.weatherFunction
    );

    // Dedicated non-VPC Cognito Admin Lambda (reaches cognito-idp over HTTPS with 0 NAT Gateways)
    const cognitoAdminLogGroup = new logs.LogGroup(this, 'CognitoAdminLogGroup', {
      logGroupName: `/aws/lambda/queuemitra-${envName}-cognito-admin`,
      retention: isProd ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.cognitoAdminFunction = new nodejs.NodejsFunction(this, 'CognitoAdminFunction', {
      functionName: `queuemitra-${envName}-cognito-admin`,
      runtime: lambda.Runtime.NODEJS_22_X,
      projectRoot: repoRoot,
      depsLockFilePath,
      entry: path.join(backendRoot, 'src/handlers/cognitoAdmin.ts'),
      handler: 'handler',
      bundling: baseBundling,
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      logGroup: cognitoAdminLogGroup,
      environment: {
        NODE_ENV: isProd ? 'production' : 'development',
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
        COGNITO_USER_POOL_ID: this.userPool.userPoolId,
        COGNITO_CLIENT_ID: this.userPoolClient.userPoolClientId,
        INTERNAL_SYNC_SECRET_ARN: internalSyncSecret.secretArn,
        ACCOUNT_FUNCTION_NAME: this.accountFunction.functionName,
      },
    });
    internalSyncSecret.grantRead(this.cognitoAdminFunction);
    this.accountFunction.grantInvoke(this.cognitoAdminFunction);

    this.cognitoAdminFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminAddUserToGroup',
          'cognito-idp:AdminRemoveUserFromGroup',
        ],
        resources: [this.userPool.userPoolArn],
      })
    );

    const cognitoAdminIntegration = new HttpLambdaIntegration(
      'CognitoAdminIntegration',
      this.cognitoAdminFunction
    );

    // Public Account Routes (handled by non-VPC CognitoAdminFunction to reach Cognito without NAT/VPCE)
    const throttledRoutes: apigwv2.HttpRoute[] = [];
    throttledRoutes.push(
      ...this.httpApi.addRoutes({
        path: '/api/account/register',
        methods: [apigwv2.HttpMethod.POST],
        integration: cognitoAdminIntegration,
      })
    );
    this.httpApi.addRoutes({
      path: '/api/account/confirm',
      methods: [apigwv2.HttpMethod.POST],
      integration: cognitoAdminIntegration,
    });
    throttledRoutes.push(
      ...this.httpApi.addRoutes({
        path: '/api/account/login',
        methods: [apigwv2.HttpMethod.POST],
        integration: cognitoAdminIntegration,
      })
    );
    this.httpApi.addRoutes({
      path: '/api/account/refresh',
      methods: [apigwv2.HttpMethod.POST],
      integration: cognitoAdminIntegration,
    });
    throttledRoutes.push(
      ...this.httpApi.addRoutes({
        path: '/api/account/forgot-password',
        methods: [apigwv2.HttpMethod.POST],
        integration: cognitoAdminIntegration,
      })
    );
    throttledRoutes.push(
      ...this.httpApi.addRoutes({
        path: '/api/account/reset-password',
        methods: [apigwv2.HttpMethod.POST],
        integration: cognitoAdminIntegration,
      })
    );
    this.httpApi.addRoutes({
      path: '/api/account/logout',
      methods: [apigwv2.HttpMethod.POST],
      integration: cognitoAdminIntegration,
    });

    // Protected Account Routes (Cognito JWT Authorizer)
    this.httpApi.addRoutes({
      path: '/api/account/me',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.PATCH],
      integration: accountIntegration,
      authorizer: jwtAuthorizer,
    });

    // Protected Notification Routes (all authenticated roles via AccountFunction)
    this.httpApi.addRoutes({
      path: '/api/notifications',
      methods: [apigwv2.HttpMethod.GET],
      integration: accountIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/notifications/unread-count',
      methods: [apigwv2.HttpMethod.GET],
      integration: accountIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/notifications/read-all',
      methods: [apigwv2.HttpMethod.PATCH],
      integration: accountIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/notifications/{notificationId}/read',
      methods: [apigwv2.HttpMethod.PATCH],
      integration: accountIntegration,
      authorizer: jwtAuthorizer,
    });

    // Protected Officer Facility Routes
    this.httpApi.addRoutes({
      path: '/api/officer/facilities',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/facilities/{id}',
      methods: [apigwv2.HttpMethod.GET],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/facilities/{facilityId}/services',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/services/{serviceId}',
      methods: [apigwv2.HttpMethod.PATCH, apigwv2.HttpMethod.DELETE],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/facilities/{facilityId}/operating-hours',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.PUT],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });

    // Protected Officer Queue Management Routes
    this.httpApi.addRoutes({
      path: '/api/officer/services/{serviceId}/queue/open',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/services/{serviceId}/queue/today',
      methods: [apigwv2.HttpMethod.GET],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/pause',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/resume',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/close',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/call-next',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/delay',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/walk-in',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/tokens',
      methods: [apigwv2.HttpMethod.GET],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/tokens/{tokenId}/arrive',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/tokens/{tokenId}/start',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/tokens/{tokenId}/complete',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/tokens/{tokenId}/no-show',
      methods: [apigwv2.HttpMethod.POST],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/eta',
      methods: [apigwv2.HttpMethod.GET],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/officer/queues/{queueId}/arrival-overview',
      methods: [apigwv2.HttpMethod.GET],
      integration: officerIntegration,
      authorizer: jwtAuthorizer,
    });

    // Public Facility Discovery Routes (unauthenticated)
    this.httpApi.addRoutes({
      path: '/api/public/categories',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    this.httpApi.addRoutes({
      path: '/api/public/facilities',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    this.httpApi.addRoutes({
      path: '/api/public/facilities/alternatives',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    this.httpApi.addRoutes({
      path: '/api/public/facilities/{facilityId}',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    this.httpApi.addRoutes({
      path: '/api/public/facilities/{facilityId}/services',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    this.httpApi.addRoutes({
      path: '/api/public/facilities/{facilityId}/operating-hours',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    this.httpApi.addRoutes({
      path: '/api/public/services/{serviceId}/queue/today',
      methods: [apigwv2.HttpMethod.GET],
      integration: publicIntegration,
    });
    throttledRoutes.push(
      ...this.httpApi.addRoutes({
        path: '/api/public/weather',
        methods: [apigwv2.HttpMethod.GET],
        integration: weatherIntegration,
      })
    );
    throttledRoutes.push(
      ...this.httpApi.addRoutes({
        path: '/api/public/weather/arrival',
        methods: [apigwv2.HttpMethod.POST],
        integration: weatherIntegration,
      })
    );

    // Protected Citizen Token Booking Routes
    this.httpApi.addRoutes({
      path: '/api/citizen/queues/{queueId}/tokens',
      methods: [apigwv2.HttpMethod.POST],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/citizen/tokens',
      methods: [apigwv2.HttpMethod.GET],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/citizen/tokens/{tokenId}',
      methods: [apigwv2.HttpMethod.GET],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/citizen/tokens/{tokenId}/cancel',
      methods: [apigwv2.HttpMethod.POST],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/citizen/tokens/{tokenId}/eta',
      methods: [apigwv2.HttpMethod.GET],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/citizen/tokens/{tokenId}/arrival-recommendation',
      methods: [apigwv2.HttpMethod.GET],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/citizen/tokens/{tokenId}/rejoin',
      methods: [apigwv2.HttpMethod.POST],
      integration: citizenIntegration,
      authorizer: jwtAuthorizer,
    });

    // Protected Admin Category Management Routes
    this.httpApi.addRoutes({
      path: '/api/admin/categories',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/categories/{code}',
      methods: [apigwv2.HttpMethod.PATCH, apigwv2.HttpMethod.DELETE],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });

    // Protected Admin Facility Approval Routes
    this.httpApi.addRoutes({
      path: '/api/admin/facilities',
      methods: [apigwv2.HttpMethod.GET],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/facilities/{id}',
      methods: [apigwv2.HttpMethod.GET],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/facilities/{id}/approve',
      methods: [apigwv2.HttpMethod.POST],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/facilities/{id}/reject',
      methods: [apigwv2.HttpMethod.POST],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/dashboard',
      methods: [apigwv2.HttpMethod.GET],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/officers',
      methods: [apigwv2.HttpMethod.GET],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/officers/{officerId}/approve',
      methods: [apigwv2.HttpMethod.POST],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/officers/{officerId}/reject',
      methods: [apigwv2.HttpMethod.POST],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/officers/{officerId}/status',
      methods: [apigwv2.HttpMethod.PATCH],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/queues',
      methods: [apigwv2.HttpMethod.GET],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/audit-logs',
      methods: [apigwv2.HttpMethod.GET],
      integration: adminIntegration,
      authorizer: jwtAuthorizer,
    });
    this.httpApi.addRoutes({
      path: '/api/admin/cognito/officers/sync-group',
      methods: [apigwv2.HttpMethod.POST],
      integration: cognitoAdminIntegration,
      authorizer: jwtAuthorizer,
    });

    // API Gateway access logging on default stage
    const apiLogGroup = new logs.LogGroup(this, 'HttpApiAccessLogGroup', {
      logGroupName: `/aws/apigateway/queuemitra-${envName}-http-api`,
      retention: isProd ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const defaultStage = this.httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
    if (defaultStage) {
      for (const route of throttledRoutes) {
        const cfnRoute = route.node.defaultChild as apigwv2.CfnRoute | undefined;
        if (cfnRoute) {
          defaultStage.addDependency(cfnRoute);
        }
      }
      defaultStage.defaultRouteSettings = {
        throttlingBurstLimit: 100,
        throttlingRateLimit: 50,
      };
      defaultStage.routeSettings = {
        'GET /api/public/weather': { ThrottlingBurstLimit: 30, ThrottlingRateLimit: 15 },
        'POST /api/public/weather/arrival': { ThrottlingBurstLimit: 30, ThrottlingRateLimit: 15 },
        'POST /api/account/login': { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 10 },
        'POST /api/account/register': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 5 },
        'POST /api/account/forgot-password': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 5 },
        'POST /api/account/reset-password': { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 5 },
      };
      defaultStage.accessLogSettings = {
        destinationArn: apiLogGroup.logGroupArn,
        format: JSON.stringify({
          requestId: '$context.requestId',
          ip: '$context.identity.sourceIp',
          requestTime: '$context.requestTime',
          httpMethod: '$context.httpMethod',
          routeKey: '$context.routeKey',
          status: '$context.status',
          responseLength: '$context.responseLength',
          integrationError: '$context.integrationErrorMessage',
        }),
      };
    }

    // 7. EventBridge, Step Functions & SNS Foundations
    this.eventBus = new events.EventBus(this, 'QueueMitraEventBus', {
      eventBusName: `queuemitra-${envName}-events`,
    });

    new events.Rule(this, 'QueueMitraScheduledJobsRule', {
      ruleName: `queuemitra-${envName}-scheduled-jobs`,
      schedule: events.Schedule.rate(cdk.Duration.minutes(5)),
      targets: [new targets.LambdaFunction(this.jobsFunction)],
    });

    const waitGracePeriod = new sfn.Wait(this, 'WaitGracePeriod', {
      time: sfn.WaitTime.secondsPath('$.waitSeconds'),
    });
    const invokeNoShowTask = new tasks.LambdaInvoke(this, 'InvokeNoShowGraceHandler', {
      lambdaFunction: this.noShowFunction,
      payloadResponseOnly: true,
    });
    this.noShowGraceStateMachine = new sfn.StateMachine(this, 'NoShowGraceStateMachine', {
      stateMachineName: `queuemitra-${envName}-noshow-grace`,
      definitionBody: sfn.DefinitionBody.fromChainable(waitGracePeriod.next(invokeNoShowTask)),
      timeout: cdk.Duration.hours(2),
    });

    this.notificationsTopic = new sns.Topic(this, 'QueueMitraNotificationsTopic', {
      topicName: `queuemitra-${envName}-notifications`,
      displayName: 'QueueMitra Notifications',
    });

    for (const fn of [
      this.officerFunction,
      this.citizenFunction,
      this.noShowFunction,
      this.jobsFunction,
    ]) {
      this.notificationsTopic.grantPublish(fn);
      // Direct-to-PhoneNumber SNS SMS publishing requires '*' resource, restricted to stack region
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['sns:Publish'],
          resources: ['*'],
          conditions: {
            StringEquals: {
              'aws:RequestedRegion': this.region,
            },
          },
        })
      );
      fn.addEnvironment('SNS_TOPIC_ARN', this.notificationsTopic.topicArn);
      fn.addEnvironment('SNS_SMS_ENABLED', 'false');
    }

    // 8. AWS Amplify Hosting (Frontend SPA — no Git repo token or secrets attached)
    this.amplifyApp = new amplify.CfnApp(this, 'QueueMitraAmplifyApp', {
      name: `queuemitra-${envName}-web`,
      platform: 'WEB',
      environmentVariables: [
        { name: 'VITE_API_BASE_URL', value: this.httpApi.apiEndpoint },
        { name: 'VITE_AWS_REGION', value: this.region },
        { name: 'VITE_COGNITO_USER_POOL_ID', value: this.userPool.userPoolId },
        { name: 'VITE_COGNITO_CLIENT_ID', value: this.userPoolClient.userPoolClientId },
        { name: 'VITE_GOOGLE_IDP_ENABLED', value: 'false' },
      ],
      customRules: [
        {
          source: '</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json)$)([^.]+$)/>',
          target: '/index.html',
          status: '200',
        },
      ],
      buildSpec: [
        'version: 1',
        'frontend:',
        '  phases:',
        '    preBuild:',
        '      commands:',
        '        - npm ci',
        '    build:',
        '      commands:',
        '        - npm --prefix frontend run build',
        '  artifacts:',
        '    baseDirectory: frontend/dist',
        '    files:',
        "      - '**/*'",
      ].join('\n'),
    });

    // 9. Safe Stack Outputs (No secrets or passwords exposed)
    new cdk.CfnOutput(this, 'ApiBaseUrl', {
      value: this.httpApi.apiEndpoint,
      description: 'API Gateway HTTP API base URL',
    });

    new cdk.CfnOutput(this, 'CognitoUserPoolId', {
      value: this.userPool.userPoolId,
      description: 'Cognito User Pool ID',
    });

    new cdk.CfnOutput(this, 'CognitoUserPoolClientId', {
      value: this.userPoolClient.userPoolClientId,
      description: 'Cognito User Pool Web Client ID',
    });

    new cdk.CfnOutput(this, 'RdsEndpointAddress', {
      value: this.database.dbInstanceEndpointAddress,
      description: 'Private RDS PostgreSQL endpoint address',
    });

    if (this.database.secret) {
      new cdk.CfnOutput(this, 'DatabaseSecretArn', {
        value: this.database.secret.secretArn,
        description: 'Secrets Manager ARN for RDS PostgreSQL credentials (ARN only)',
      });
    }

    new cdk.CfnOutput(this, 'SnsTopicArn', {
      value: this.notificationsTopic.topicArn,
      description: 'SNS Topic ARN for optional notifications',
    });

    new cdk.CfnOutput(this, 'AmplifyAppId', {
      value: this.amplifyApp.attrAppId,
      description: 'AWS Amplify Hosting App ID',
    });

    new cdk.CfnOutput(this, 'AmplifyDefaultDomain', {
      value: `https://main.${this.amplifyApp.attrDefaultDomain}`,
      description: 'Default HTTPS domain once a branch is connected/deployed in Amplify',
    });

    new cdk.CfnOutput(this, 'TempMigrationFunctionName', {
      value: tempMigrationFunction.functionName,
      description: 'TEMPORARY one-time database migration Lambda name (remove after migrations complete)',
    });

    new cdk.CfnOutput(this, 'TempAdminBootstrapFunctionName', {
      value: tempAdminBootstrapFunction.functionName,
      description: 'TEMPORARY one-time admin bootstrap Lambda name (remove after initial admin bootstrap)',
    });
  }
}
