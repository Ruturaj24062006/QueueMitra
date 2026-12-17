import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as events from 'aws-cdk-lib/aws-events';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as sns from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';

export interface QueueMitraStackProps extends cdk.StackProps {
  environmentName?: 'dev' | 'prod';
  allowedOrigins?: string[];
}

export class QueueMitraStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly lambdaSecurityGroup: ec2.SecurityGroup;
  public readonly rdsSecurityGroup: ec2.SecurityGroup;
  public readonly database: rds.DatabaseInstance;
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly httpApi: apigwv2.HttpApi;
  public readonly healthCheckFunction: lambda.Function;
  public readonly eventBus: events.EventBus;
  public readonly notificationsTopic: sns.Topic;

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

    this.healthCheckFunction = new lambda.Function(this, 'HealthCheckFunction', {
      functionName: `queuemitra-${envName}-health`,
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'src/handlers/health.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/dist')),
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      logGroup: healthLogGroup,
      environment: {
        NODE_ENV: isProd ? 'production' : 'development',
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      },
    });

    // 6. Amazon API Gateway HTTP API + Cognito JWT Authorizer
    const corsOrigins = isProd
      ? props?.allowedOrigins ?? ['https://queuemitra.example.com']
      : ['http://localhost:5173'];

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

    // Prepared JWT authorizer for protected routes in Step 4+ (/api/account/*, /api/citizen/*, /api/officer/*, /api/admin/*)
    new HttpUserPoolAuthorizer('QueueMitraJwtAuthorizer', this.userPool, {
      userPoolClients: [this.userPoolClient],
      authorizerName: `queuemitra-${envName}-cognito-jwt`,
    });

    this.httpApi.addRoutes({
      path: '/health',
      methods: [apigwv2.HttpMethod.GET],
      integration: new HttpLambdaIntegration('HealthCheckIntegration', this.healthCheckFunction),
    });

    // API Gateway access logging on default stage
    const apiLogGroup = new logs.LogGroup(this, 'HttpApiAccessLogGroup', {
      logGroupName: `/aws/apigateway/queuemitra-${envName}-http-api`,
      retention: isProd ? logs.RetentionDays.ONE_MONTH : logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const defaultStage = this.httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
    if (defaultStage) {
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

    // 7. EventBridge & SNS Foundations (no active scheduled jobs or messages yet)
    this.eventBus = new events.EventBus(this, 'QueueMitraEventBus', {
      eventBusName: `queuemitra-${envName}-events`,
    });

    this.notificationsTopic = new sns.Topic(this, 'QueueMitraNotificationsTopic', {
      topicName: `queuemitra-${envName}-notifications`,
      displayName: 'QueueMitra Notifications',
    });

    // 8. Safe Stack Outputs (No secrets or passwords exposed)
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
  }
}
