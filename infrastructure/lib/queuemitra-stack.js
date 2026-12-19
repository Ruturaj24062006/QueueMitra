"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueueMitraStack = void 0;
const path = require("path");
const cdk = require("aws-cdk-lib");
const amplify = require("aws-cdk-lib/aws-amplify");
const apigwv2 = require("aws-cdk-lib/aws-apigatewayv2");
const aws_apigatewayv2_authorizers_1 = require("aws-cdk-lib/aws-apigatewayv2-authorizers");
const aws_apigatewayv2_integrations_1 = require("aws-cdk-lib/aws-apigatewayv2-integrations");
const cognito = require("aws-cdk-lib/aws-cognito");
const ec2 = require("aws-cdk-lib/aws-ec2");
const events = require("aws-cdk-lib/aws-events");
const targets = require("aws-cdk-lib/aws-events-targets");
const iam = require("aws-cdk-lib/aws-iam");
const lambda = require("aws-cdk-lib/aws-lambda");
const nodejs = require("aws-cdk-lib/aws-lambda-nodejs");
const location = require("aws-cdk-lib/aws-location");
const logs = require("aws-cdk-lib/aws-logs");
const rds = require("aws-cdk-lib/aws-rds");
const secretsmanager = require("aws-cdk-lib/aws-secretsmanager");
const sns = require("aws-cdk-lib/aws-sns");
const sfn = require("aws-cdk-lib/aws-stepfunctions");
const tasks = require("aws-cdk-lib/aws-stepfunctions-tasks");
class QueueMitraStack extends cdk.Stack {
    vpc;
    lambdaSecurityGroup;
    rdsSecurityGroup;
    secretsManagerEndpointSecurityGroup;
    secretsManagerVpcEndpoint;
    cognitoIdpEndpointSecurityGroup;
    cognitoIdpVpcEndpoint;
    databaseLambdaVpcConfig;
    database;
    userPool;
    userPoolClient;
    httpApi;
    healthCheckFunction;
    accountFunction;
    officerFunction;
    adminFunction;
    publicFunction;
    citizenFunction;
    weatherFunction;
    cognitoAdminFunction;
    noShowFunction;
    jobsFunction;
    noShowGraceStateMachine;
    eventBus;
    notificationsTopic;
    routeCalculator;
    amplifyApp;
    constructor(scope, id, props) {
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
        this.rdsSecurityGroup.addIngressRule(this.lambdaSecurityGroup, ec2.Port.tcp(5432), 'Allow PostgreSQL connections from backend Lambda security group only');
        // Secrets Manager Interface VPC Endpoint (allows VPC Lambdas to fetch DB credentials without a NAT Gateway)
        this.secretsManagerEndpointSecurityGroup = new ec2.SecurityGroup(this, 'SecretsManagerEndpointSecurityGroup', {
            vpc: this.vpc,
            securityGroupName: `queuemitra-${envName}-secretsmanager-vpce-sg`,
            description: 'Security group for Secrets Manager Interface VPC Endpoint',
            allowAllOutbound: false,
        });
        this.secretsManagerEndpointSecurityGroup.addIngressRule(this.lambdaSecurityGroup, ec2.Port.tcp(443), 'Allow HTTPS (443) to Secrets Manager endpoint from backend Lambda security group only');
        this.secretsManagerVpcEndpoint = new ec2.InterfaceVpcEndpoint(this, 'SecretsManagerVpcEndpoint', {
            vpc: this.vpc,
            service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
            // Dev cost optimization: 1 AZ/ENI (~$9.36/mo); Prod uses both AZs for HA
            subnets: isProd
                ? { subnetType: ec2.SubnetType.PRIVATE_ISOLATED }
                : { subnets: [this.vpc.isolatedSubnets[0]] },
            securityGroups: [this.secretsManagerEndpointSecurityGroup],
            privateDnsEnabled: true,
            open: false,
        });
        // Cognito IDP Interface VPC Endpoint only in production (dev routes Cognito APIs via non-VPC CognitoAdminFunction to save ~$18.72/mo)
        if (isProd) {
            this.cognitoIdpEndpointSecurityGroup = new ec2.SecurityGroup(this, 'CognitoIdpEndpointSecurityGroup', {
                vpc: this.vpc,
                securityGroupName: `queuemitra-${envName}-cognito-idp-vpce-sg`,
                description: 'Security group for Cognito IDP Interface VPC Endpoint',
                allowAllOutbound: false,
            });
            this.cognitoIdpEndpointSecurityGroup.addIngressRule(this.lambdaSecurityGroup, ec2.Port.tcp(443), 'Allow HTTPS (443) to Cognito IDP endpoint from backend Lambda security group only');
            this.cognitoIdpVpcEndpoint = new ec2.InterfaceVpcEndpoint(this, 'CognitoIdpVpcEndpoint', {
                vpc: this.vpc,
                service: new ec2.InterfaceVpcEndpointAwsService('cognito-idp'),
                subnets: {
                    subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
                },
                securityGroups: [this.cognitoIdpEndpointSecurityGroup],
                privateDnsEnabled: true,
                open: false,
            });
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
        const baseBundling = {
            format: nodejs.OutputFormat.CJS,
            target: 'node22',
            minify: true,
            sourceMap: false,
            externalModules: ['pg-native'],
        };
        const dbBundling = {
            ...baseBundling,
            commandHooks: {
                beforeBundling: () => [],
                beforeInstall: () => [],
                afterBundling: (_inputDir, outputDir) => {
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
        const contextOriginsRaw = this.node.tryGetContext('allowedOrigins');
        const contextOrigins = contextOriginsRaw
            ? contextOriginsRaw
                .split(',')
                .map((o) => o.trim())
                .filter(Boolean)
            : undefined;
        const corsOrigins = isProd ? (props?.allowedOrigins ?? contextOrigins) : ['http://localhost:5173'];
        if (isProd) {
            if (!corsOrigins || corsOrigins.length === 0) {
                throw new Error('Production deployment requires explicit allowedOrigins via stack props or `-c allowedOrigins=https://your-domain`.');
            }
            for (const origin of corsOrigins) {
                const lower = origin.toLowerCase();
                if (!lower.startsWith('https://') ||
                    lower.includes('localhost') ||
                    lower.includes('127.0.0.1') ||
                    lower.includes('example.com')) {
                    throw new Error(`Invalid production CORS origin "${origin}": must be a non-placeholder https:// domain.`);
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
        const jwtAuthorizer = new aws_apigatewayv2_authorizers_1.HttpUserPoolAuthorizer('QueueMitraJwtAuthorizer', this.userPool, {
            userPoolClients: [this.userPoolClient],
            authorizerName: `queuemitra-${envName}-cognito-jwt`,
        });
        this.httpApi.addRoutes({
            path: '/health',
            methods: [apigwv2.HttpMethod.GET],
            integration: new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('HealthCheckIntegration', this.healthCheckFunction),
        });
        // Account, Officer, and Admin Lambda Functions (VPC-attached for RDS & Secrets Manager VPCE access)
        const commonDbEnv = {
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
        const createApiLambda = (idPrefix, nameSuffix, entryRelativePath, timeout = cdk.Duration.seconds(15)) => {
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
        const migrationBundling = {
            ...baseBundling,
            commandHooks: {
                beforeBundling: () => [],
                beforeInstall: () => [],
                afterBundling: (_inputDir, outputDir) => {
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
            tempMigrationFunction.addToRolePolicy(new iam.PolicyStatement({
                actions: ['secretsmanager:GetSecretValue'],
                resources: [this.database.secret.secretArn],
            }));
        }
        // Temporary one-time in-VPC Lambda for bootstrapping the first ADMIN user in PostgreSQL (remove after bootstrap)
        const tempAdminBootstrapLogGroup = new logs.LogGroup(this, 'TempAdminBootstrapLogGroup', {
            logGroupName: `/aws/lambda/queuemitra-${envName}-temp-admin-bootstrap`,
            retention: logs.RetentionDays.ONE_WEEK,
            removalPolicy: cdk.RemovalPolicy.DESTROY,
        });
        const tempAdminBootstrapFunction = new nodejs.NodejsFunction(this, 'TempAdminBootstrapFunction', {
            functionName: `queuemitra-${envName}-temp-admin-bootstrap`,
            description: 'TEMPORARY: One-time in-VPC PostgreSQL initial ADMIN bootstrap runner (remove after bootstrap)',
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
        });
        if (this.database.secret) {
            tempAdminBootstrapFunction.addToRolePolicy(new iam.PolicyStatement({
                actions: ['secretsmanager:GetSecretValue'],
                resources: [this.database.secret.secretArn],
            }));
        }
        this.accountFunction = createApiLambda('Account', 'account', 'src/handlers/account.ts');
        this.accountFunction.addToRolePolicy(new iam.PolicyStatement({
            actions: ['cognito-idp:AdminAddUserToGroup'],
            resources: [this.userPool.userPoolArn],
        }));
        this.officerFunction = createApiLambda('Officer', 'officer', 'src/handlers/officer.ts');
        this.adminFunction = createApiLambda('Admin', 'admin', 'src/handlers/admin.ts');
        // AdminFunction runs inside PRIVATE_ISOLATED subnets (0 NAT); Cognito group sync is handled by non-VPC CognitoAdminFunction.
        this.adminFunction.addEnvironment('SKIP_IN_VPC_COGNITO', 'true');
        this.adminFunction.addEnvironment('INTERNAL_SYNC_SECRET_ARN', internalSyncSecret.secretArn);
        internalSyncSecret.grantRead(this.adminFunction);
        this.publicFunction = createApiLambda('Public', 'public', 'src/handlers/public.ts');
        this.citizenFunction = createApiLambda('Citizen', 'citizen', 'src/handlers/citizen.ts');
        this.noShowFunction = createApiLambda('NoShow', 'noshow', 'src/handlers/noshow.ts');
        this.jobsFunction = createApiLambda('Jobs', 'jobs', 'src/handlers/jobs.ts', cdk.Duration.seconds(30));
        const accountIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('AccountIntegration', this.accountFunction);
        const officerIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('OfficerIntegration', this.officerFunction);
        const adminIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('AdminIntegration', this.adminFunction);
        const publicIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('PublicIntegration', this.publicFunction);
        const citizenIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('CitizenIntegration', this.citizenFunction);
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
        this.weatherFunction.addToRolePolicy(new iam.PolicyStatement({
            actions: ['geo:CalculateRoute'],
            resources: [this.routeCalculator.attrArn],
        }));
        const weatherIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('WeatherIntegration', this.weatherFunction);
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
        this.cognitoAdminFunction.addToRolePolicy(new iam.PolicyStatement({
            actions: [
                'cognito-idp:AdminAddUserToGroup',
                'cognito-idp:AdminRemoveUserFromGroup',
            ],
            resources: [this.userPool.userPoolArn],
        }));
        const cognitoAdminIntegration = new aws_apigatewayv2_integrations_1.HttpLambdaIntegration('CognitoAdminIntegration', this.cognitoAdminFunction);
        // Public Account Routes (handled by non-VPC CognitoAdminFunction to reach Cognito without NAT/VPCE)
        const throttledRoutes = [];
        throttledRoutes.push(...this.httpApi.addRoutes({
            path: '/api/account/register',
            methods: [apigwv2.HttpMethod.POST],
            integration: cognitoAdminIntegration,
        }));
        this.httpApi.addRoutes({
            path: '/api/account/confirm',
            methods: [apigwv2.HttpMethod.POST],
            integration: cognitoAdminIntegration,
        });
        throttledRoutes.push(...this.httpApi.addRoutes({
            path: '/api/account/login',
            methods: [apigwv2.HttpMethod.POST],
            integration: cognitoAdminIntegration,
        }));
        this.httpApi.addRoutes({
            path: '/api/account/refresh',
            methods: [apigwv2.HttpMethod.POST],
            integration: cognitoAdminIntegration,
        });
        throttledRoutes.push(...this.httpApi.addRoutes({
            path: '/api/account/forgot-password',
            methods: [apigwv2.HttpMethod.POST],
            integration: cognitoAdminIntegration,
        }));
        throttledRoutes.push(...this.httpApi.addRoutes({
            path: '/api/account/reset-password',
            methods: [apigwv2.HttpMethod.POST],
            integration: cognitoAdminIntegration,
        }));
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
        throttledRoutes.push(...this.httpApi.addRoutes({
            path: '/api/public/weather',
            methods: [apigwv2.HttpMethod.GET],
            integration: weatherIntegration,
        }));
        throttledRoutes.push(...this.httpApi.addRoutes({
            path: '/api/public/weather/arrival',
            methods: [apigwv2.HttpMethod.POST],
            integration: weatherIntegration,
        }));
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
        const defaultStage = this.httpApi.defaultStage?.node.defaultChild;
        if (defaultStage) {
            for (const route of throttledRoutes) {
                const cfnRoute = route.node.defaultChild;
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
            fn.addToRolePolicy(new iam.PolicyStatement({
                actions: ['sns:Publish'],
                resources: ['*'],
                conditions: {
                    StringEquals: {
                        'aws:RequestedRegion': this.region,
                    },
                },
            }));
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
exports.QueueMitraStack = QueueMitraStack;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicXVldWVtaXRyYS1zdGFjay5qcyIsInNvdXJjZVJvb3QiOiIiLCJzb3VyY2VzIjpbInF1ZXVlbWl0cmEtc3RhY2sudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBQUEsNkJBQTZCO0FBQzdCLG1DQUFtQztBQUNuQyxtREFBbUQ7QUFDbkQsd0RBQXdEO0FBQ3hELDJGQUFrRjtBQUNsRiw2RkFBa0Y7QUFDbEYsbURBQW1EO0FBQ25ELDJDQUEyQztBQUMzQyxpREFBaUQ7QUFDakQsMERBQTBEO0FBQzFELDJDQUEyQztBQUMzQyxpREFBaUQ7QUFDakQsd0RBQXdEO0FBQ3hELHFEQUFxRDtBQUNyRCw2Q0FBNkM7QUFDN0MsMkNBQTJDO0FBQzNDLGlFQUFpRTtBQUNqRSwyQ0FBMkM7QUFDM0MscURBQXFEO0FBQ3JELDZEQUE2RDtBQVE3RCxNQUFhLGVBQWdCLFNBQVEsR0FBRyxDQUFDLEtBQUs7SUFDNUIsR0FBRyxDQUFVO0lBQ2IsbUJBQW1CLENBQW9CO0lBQ3ZDLGdCQUFnQixDQUFvQjtJQUNwQyxtQ0FBbUMsQ0FBb0I7SUFDdkQseUJBQXlCLENBQTJCO0lBQ3BELCtCQUErQixDQUFxQjtJQUNwRCxxQkFBcUIsQ0FBNEI7SUFDakQsdUJBQXVCLENBSXJDO0lBQ2MsUUFBUSxDQUF1QjtJQUMvQixRQUFRLENBQW1CO0lBQzNCLGNBQWMsQ0FBeUI7SUFDdkMsT0FBTyxDQUFrQjtJQUN6QixtQkFBbUIsQ0FBa0I7SUFDckMsZUFBZSxDQUFrQjtJQUNqQyxlQUFlLENBQWtCO0lBQ2pDLGFBQWEsQ0FBa0I7SUFDL0IsY0FBYyxDQUFrQjtJQUNoQyxlQUFlLENBQWtCO0lBQ2pDLGVBQWUsQ0FBa0I7SUFDakMsb0JBQW9CLENBQWtCO0lBQ3RDLGNBQWMsQ0FBa0I7SUFDaEMsWUFBWSxDQUFrQjtJQUM5Qix1QkFBdUIsQ0FBbUI7SUFDMUMsUUFBUSxDQUFrQjtJQUMxQixrQkFBa0IsQ0FBWTtJQUM5QixlQUFlLENBQThCO0lBQzdDLFVBQVUsQ0FBaUI7SUFFM0MsWUFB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RSwwQ0FBMEM7U0FDeEQsQ0FBQyxDQUFDO1FBRUgsSUFBSSxHQUFHLENBQUMsU0FBUyxDQUFDLElBQUksRUFBRSxjQUFjLEVBQUU7WUFDdEMsS0FBSyxFQUFFLElBQUksQ0FBQyxVQUFVLENBQUMsU0FBUztZQUNoQyxXQUFXLEVBQUUsNEJBQTRCO1NBQzFDLENBQUMsQ0FBQztRQUVILElBQUksR0FBRyxDQUFDLFNBQVMsQ0FBQyxJQUFJLEVBQUUsc0JBQXNCLEVBQUU7WUFDOUMsS0FBSyxFQUFFLGdCQUFnQixJQUFJLENBQUMsVUFBVSxDQUFDLGlCQUFpQixFQUFFO1lBQzFELFdBQVcsRUFBRSxxRUFBcUU7U0FDbkYsQ0FBQyxDQUFDO1FBRUgsSUFBSSxHQUFHLENBQUMsU0FBUyxDQUFDLElBQUksRUFBRSwyQkFBMkIsRUFBRTtZQUNuRCxLQUFLLEVBQUUscUJBQXFCLENBQUMsWUFBWTtZQUN6QyxXQUFXLEVBQUUsc0ZBQXNGO1NBQ3BHLENBQUMsQ0FBQztRQUVILElBQUksR0FBRyxDQUFDLFNBQVMsQ0FBQyxJQUFJLEVBQUUsZ0NBQWdDLEVBQUU7WUFDeEQsS0FBSyxFQUFFLDBCQUEwQixDQUFDLFlBQVk7WUFDOUMsV0FBVyxFQUFFLHVGQUF1RjtTQUNyRyxDQUFDLENBQUM7SUFDTCxDQUFDO0NBQ0Y7QUF6c0NELDBDQXlzQ0MiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgKiBhcyBwYXRoIGZyb20gJ3BhdGgnO1xuaW1wb3J0ICogYXMgY2RrIGZyb20gJ2F3cy1jZGstbGliJztcbmltcG9ydCAqIGFzIGFtcGxpZnkgZnJvbSAnYXdzLWNkay1saWIvYXdzLWFtcGxpZnknO1xuaW1wb3J0ICogYXMgYXBpZ3d2MiBmcm9tICdhd3MtY2RrLWxpYi9hd3MtYXBpZ2F0ZXdheXYyJztcbmltcG9ydCB7IEh0dHBVc2VyUG9vbEF1dGhvcml6ZXIgfSBmcm9tICdhd3MtY2RrLWxpYi9hd3MtYXBpZ2F0ZXdheXYyLWF1dGhvcml6ZXJzJztcbmltcG9ydCB7IEh0dHBMYW1iZGFJbnRlZ3JhdGlvbiB9IGZyb20gJ2F3cy1jZGstbGliL2F3cy1hcGlnYXRld2F5djItaW50ZWdyYXRpb25zJztcbmltcG9ydCAqIGFzIGNvZ25pdG8gZnJvbSAnYXdzLWNkay1saWIvYXdzLWNvZ25pdG8nO1xuaW1wb3J0ICogYXMgZWMyIGZyb20gJ2F3cy1jZGstbGliL2F3cy1lYzInO1xuaW1wb3J0ICogYXMgZXZlbnRzIGZyb20gJ2F3cy1jZGstbGliL2F3cy1ldmVudHMnO1xuaW1wb3J0ICogYXMgdGFyZ2V0cyBmcm9tICdhd3MtY2RrLWxpYi9hd3MtZXZlbnRzLXRhcmdldHMnO1xuaW1wb3J0ICogYXMgaWFtIGZyb20gJ2F3cy1jZGstbGliL2F3cy1pYW0nO1xuaW1wb3J0ICogYXMgbGFtYmRhIGZyb20gJ2F3cy1jZGstbGliL2F3cy1sYW1iZGEnO1xuaW1wb3J0ICogYXMgbm9kZWpzIGZyb20gJ2F3cy1jZGstbGliL2F3cy1sYW1iZGEtbm9kZWpzJztcbmltcG9ydCAqIGFzIGxvY2F0aW9uIGZyb20gJ2F3cy1jZGstbGliL2F3cy1sb2NhdGlvbic7XG5pbXBvcnQgKiBhcyBsb2dzIGZyb20gJ2F3cy1jZGstbGliL2F3cy1sb2dzJztcbmltcG9ydCAqIGFzIHJkcyBmcm9tICdhd3MtY2RrLWxpYi9hd3MtcmRzJztcbmltcG9ydCAqIGFzIHNlY3JldHNtYW5hZ2VyIGZyb20gJ2F3cy1jZGstbGliL2F3cy1zZWNyZXRzbWFuYWdlcic7XG5pbXBvcnQgKiBhcyBzbnMgZnJvbSAnYXdzLWNkay1saWIvYXdzLXNucyc7XG5pbXBvcnQgKiBhcyBzZm4gZnJvbSAnYXdzLWNkay1saWIvYXdzLXN0ZXBmdW5jdGlvbnMnO1xuaW1wb3J0ICogYXMgdGFza3MgZnJvbSAnYXdzLWNkay1saWIvYXdzLXN0ZXBmdW5jdGlvbnMtdGFza3MnO1xuaW1wb3J0IHsgQ29uc3RydWN0IH0gZnJvbSAnY29uc3RydWN0cyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgUXVldWVNaXRyYVN0YWNrUHJvcHMgZXh0ZW5kcyBjZGsuU3RhY2tQcm9wcyB7XG4gIGVudmlyb25tZW50TmFtZT86ICdkZXYnIHwgJ3Byb2QnO1xuICBhbGxvd2VkT3JpZ2lucz86IHN0cmluZ1tdO1xufVxuXG5leHBvcnQgY2xhc3MgUXVldWVNaXRyYVN0YWNrIGV4dGVuZHMgY2RrLlN0YWNrIHtcbiAgcHVibGljIHJlYWRvbmx5IHZwYzogZWMyLlZwYztcbiAgcHVibGljIHJlYWRvbmx5IGxhbWJkYVNlY3VyaXR5R3JvdXA6IGVjMi5TZWN1cml0eUdyb3VwO1xuICBwdWJsaWMgcmVhZG9ubHkgcmRzU2VjdXJpdHlHcm91cDogZWMyLlNlY3VyaXR5R3JvdXA7XG4gIHB1YmxpYyByZWFkb25seSBzZWNyZXRzTWFuYWdlckVuZHBvaW50U2VjdXJpdHlHcm91cDogZWMyLlNlY3VyaXR5R3JvdXA7XG4gIHB1YmxpYyByZWFkb25seSBzZWNyZXRzTWFuYWdlclZwY0VuZHBvaW50OiBlYzIuSW50ZXJmYWNlVnBjRW5kcG9pbnQ7XG4gIHB1YmxpYyByZWFkb25seSBjb2duaXRvSWRwRW5kcG9pbnRTZWN1cml0eUdyb3VwPzogZWMyLlNlY3VyaXR5R3JvdXA7XG4gIHB1YmxpYyByZWFkb25seSBjb2duaXRvSWRwVnBjRW5kcG9pbnQ/OiBlYzIuSW50ZXJmYWNlVnBjRW5kcG9pbnQ7XG4gIHB1YmxpYyByZWFkb25seSBkYXRhYmFzZUxhbWJkYVZwY0NvbmZpZzoge1xuICAgIHZwYzogZWMyLklWcGM7XG4gICAgdnBjU3VibmV0czogZWMyLlN1Ym5ldFNlbGVjdGlvbjtcbiAgICBzZWN1cml0eUdyb3VwczogZWMyLklTZWN1cml0eUdyb3VwW107XG4gIH07XG4gIHB1YmxpYyByZWFkb25seSBkYXRhYmFzZTogcmRzLkRhdGFiYXNlSW5zdGFuY2U7XG4gIHB1YmxpYyByZWFkb25seSB1c2VyUG9vbDogY29nbml0by5Vc2VyUG9vbDtcbiAgcHVibGljIHJlYWRvbmx5IHVzZXJQb29sQ2xpZW50OiBjb2duaXRvLlVzZXJQb29sQ2xpZW50O1xuICBwdWJsaWMgcmVhZG9ubHkgaHR0cEFwaTogYXBpZ3d2Mi5IdHRwQXBpO1xuICBwdWJsaWMgcmVhZG9ubHkgaGVhbHRoQ2hlY2tGdW5jdGlvbjogbGFtYmRhLkZ1bmN0aW9uO1xuICBwdWJsaWMgcmVhZG9ubHkgYWNjb3VudEZ1bmN0aW9uOiBsYW1iZGEuRnVuY3Rpb247XG4gIHB1YmxpYyByZWFkb25seSBvZmZpY2VyRnVuY3Rpb246IGxhbWJkYS5GdW5jdGlvbjtcbiAgcHVibGljIHJlYWRvbmx5IGFkbWluRnVuY3Rpb246IGxhbWJkYS5GdW5jdGlvbjtcbiAgcHVibGljIHJlYWRvbmx5IHB1YmxpY0Z1bmN0aW9uOiBsYW1iZGEuRnVuY3Rpb247XG4gIHB1YmxpYyByZWFkb25seSBjaXRpemVuRnVuY3Rpb246IGxhbWJkYS5GdW5jdGlvbjtcbiAgcHVibGljIHJlYWRvbmx5IHdlYXRoZXJGdW5jdGlvbjogbGFtYmRhLkZ1bmN0aW9uO1xuICBwdWJsaWMgcmVhZG9ubHkgY29nbml0b0FkbWluRnVuY3Rpb246IGxhbWJkYS5GdW5jdGlvbjtcbiAgcHVibGljIHJlYWRvbmx5IG5vU2hvd0Z1bmN0aW9uOiBsYW1iZGEuRnVuY3Rpb247XG4gIHB1YmxpYyByZWFkb25seSBqb2JzRnVuY3Rpb246IGxhbWJkYS5GdW5jdGlvbjtcbiAgcHVibGljIHJlYWRvbmx5IG5vU2hvd0dyYWNlU3RhdGVNYWNoaW5lOiBzZm4uU3RhdGVNYWNoaW5lO1xuICBwdWJsaWMgcmVhZG9ubHkgZXZlbnRCdXM6IGV2ZW50cy5FdmVudEJ1cztcbiAgcHVibGljIHJlYWRvbmx5IG5vdGlmaWNhdGlvbnNUb3BpYzogc25zLlRvcGljO1xuICBwdWJsaWMgcmVhZG9ubHkgcm91dGVDYWxjdWxhdG9yOiBsb2NhdGlvbi5DZm5Sb3V0ZUNhbGN1bGF0b3I7XG4gIHB1YmxpYyByZWFkb25seSBhbXBsaWZ5QXBwOiBhbXBsaWZ5LkNmbkFwcDtcblxuICBjb25zdHJ1Y3RvcihzY29wZTogQ29uc3RydWN0LCBpZDogc3RyaW5nLCBwcm9wcz86IFF1ZXVlTWl0cmFTdGFja1Byb3BzKSB7XG4gICAgc3VwZXIoc2NvcGUsIGlkLCBwcm9wcyk7XG5cbiAgICBjb25zdCBlbnZOYW1lID0gcHJvcHM/LmVudmlyb25tZW50TmFtZSA/PyAnZGV2JztcbiAgICBjb25zdCBpc1Byb2QgPSBlbnZOYW1lID09PSAncHJvZCc7XG5cbiAgICAvLyAxLiBBbWF6b24gVlBDICgyIEFacywgcHJpdmF0ZSBpc29sYXRlZCBzdWJuZXRzIGZvciBSRFMsIDAgTkFUIEdhdGV3YXlzIHRvIGF2b2lkIH4kMzIvbW8gaWRsZSBjb3N0KVxuICAgIHRoaXMudnBjID0gbmV3IGVjMi5WcGModGhpcywgJ1F1ZXVlTWl0cmFWcGMnLCB7XG4gICAgICB2cGNOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LXZwY2AsXG4gICAgICBtYXhBenM6IDIsXG4gICAgICBuYXRHYXRld2F5czogMCxcbiAgICAgIHN1Ym5ldENvbmZpZ3VyYXRpb246IFtcbiAgICAgICAge1xuICAgICAgICAgIG5hbWU6ICdQdWJsaWMnLFxuICAgICAgICAgIHN1Ym5ldFR5cGU6IGVjMi5TdWJuZXRUeXBlLlBVQkxJQyxcbiAgICAgICAgICBjaWRyTWFzazogMjQsXG4gICAgICAgIH0sXG4gICAgICAgIHtcbiAgICAgICAgICBuYW1lOiAnUHJpdmF0ZURiJyxcbiAgICAgICAgICBzdWJuZXRUeXBlOiBlYzIuU3VibmV0VHlwZS5QUklWQVRFX0lTT0xBVEVELFxuICAgICAgICAgIGNpZHJNYXNrOiAyNCxcbiAgICAgICAgfSxcbiAgICAgIF0sXG4gICAgfSk7XG5cbiAgICAvLyAyLiBTZWN1cml0eSBHcm91cHMgKFJEUyBhY2NlcHRzIHBvcnQgNTQzMiBvbmx5IGZyb20gYmFja2VuZCBMYW1iZGEgc2VjdXJpdHkgZ3JvdXApXG4gICAgdGhpcy5sYW1iZGFTZWN1cml0eUdyb3VwID0gbmV3IGVjMi5TZWN1cml0eUdyb3VwKHRoaXMsICdMYW1iZGFTZWN1cml0eUdyb3VwJywge1xuICAgICAgdnBjOiB0aGlzLnZwYyxcbiAgICAgIHNlY3VyaXR5R3JvdXBOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LWxhbWJkYS1zZ2AsXG4gICAgICBkZXNjcmlwdGlvbjogJ1NlY3VyaXR5IGdyb3VwIGZvciBRdWV1ZU1pdHJhIGJhY2tlbmQgTGFtYmRhIGZ1bmN0aW9ucyBhY2Nlc3NpbmcgUkRTJyxcbiAgICAgIGFsbG93QWxsT3V0Ym91bmQ6IHRydWUsXG4gICAgfSk7XG5cbiAgICB0aGlzLnJkc1NlY3VyaXR5R3JvdXAgPSBuZXcgZWMyLlNlY3VyaXR5R3JvdXAodGhpcywgJ1Jkc1NlY3VyaXR5R3JvdXAnLCB7XG4gICAgICB2cGM6IHRoaXMudnBjLFxuICAgICAgc2VjdXJpdHlHcm91cE5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tcmRzLXNnYCxcbiAgICAgIGRlc2NyaXB0aW9uOiAnU2VjdXJpdHkgZ3JvdXAgZm9yIFF1ZXVlTWl0cmEgUG9zdGdyZVNRTCBSRFMgaW5zdGFuY2UnLFxuICAgICAgYWxsb3dBbGxPdXRib3VuZDogZmFsc2UsXG4gICAgfSk7XG5cbiAgICB0aGlzLnJkc1NlY3VyaXR5R3JvdXAuYWRkSW5ncmVzc1J1bGUoXG4gICAgICB0aGlzLmxhbWJkYVNlY3VyaXR5R3JvdXAsXG4gICAgICBlYzIuUG9ydC50Y3AoNTQzMiksXG4gICAgICAnQWxsb3cgUG9zdGdyZVNRTCBjb25uZWN0aW9ucyBmcm9tIGJhY2tlbmQgTGFtYmRhIHNlY3VyaXR5IGdyb3VwIG9ubHknXG4gICAgKTtcblxuICAgIC8vIFNlY3JldHMgTWFuYWdlciBJbnRlcmZhY2UgVlBDIEVuZHBvaW50IChhbGxvd3MgVlBDIExhbWJkYXMgdG8gZmV0Y2ggREIgY3JlZGVudGlhbHMgd2l0aG91dCBhIE5BVCBHYXRld2F5KVxuICAgIHRoaXMuc2VjcmV0c01hbmFnZXJFbmRwb2ludFNlY3VyaXR5R3JvdXAgPSBuZXcgZWMyLlNlY3VyaXR5R3JvdXAoXG4gICAgICB0aGlzLFxuICAgICAgJ1NlY3JldHNNYW5hZ2VyRW5kcG9pbnRTZWN1cml0eUdyb3VwJyxcbiAgICAgIHtcbiAgICAgICAgdnBjOiB0aGlzLnZwYyxcbiAgICAgICAgc2VjdXJpdHlHcm91cE5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tc2VjcmV0c21hbmFnZXItdnBjZS1zZ2AsXG4gICAgICAgIGRlc2NyaXB0aW9uOiAnU2VjdXJpdHkgZ3JvdXAgZm9yIFNlY3JldHMgTWFuYWdlciBJbnRlcmZhY2UgVlBDIEVuZHBvaW50JyxcbiAgICAgICAgYWxsb3dBbGxPdXRib3VuZDogZmFsc2UsXG4gICAgICB9XG4gICAgKTtcblxuICAgIHRoaXMuc2VjcmV0c01hbmFnZXJFbmRwb2ludFNlY3VyaXR5R3JvdXAuYWRkSW5ncmVzc1J1bGUoXG4gICAgICB0aGlzLmxhbWJkYVNlY3VyaXR5R3JvdXAsXG4gICAgICBlYzIuUG9ydC50Y3AoNDQzKSxcbiAgICAgICdBbGxvdyBIVFRQUyAoNDQzKSB0byBTZWNyZXRzIE1hbmFnZXIgZW5kcG9pbnQgZnJvbSBiYWNrZW5kIExhbWJkYSBzZWN1cml0eSBncm91cCBvbmx5J1xuICAgICk7XG5cbiAgICB0aGlzLnNlY3JldHNNYW5hZ2VyVnBjRW5kcG9pbnQgPSBuZXcgZWMyLkludGVyZmFjZVZwY0VuZHBvaW50KFxuICAgICAgdGhpcyxcbiAgICAgICdTZWNyZXRzTWFuYWdlclZwY0VuZHBvaW50JyxcbiAgICAgIHtcbiAgICAgICAgdnBjOiB0aGlzLnZwYyxcbiAgICAgICAgc2VydmljZTogZWMyLkludGVyZmFjZVZwY0VuZHBvaW50QXdzU2VydmljZS5TRUNSRVRTX01BTkFHRVIsXG4gICAgICAgIC8vIERldiBjb3N0IG9wdGltaXphdGlvbjogMSBBWi9FTkkgKH4kOS4zNi9tbyk7IFByb2QgdXNlcyBib3RoIEFacyBmb3IgSEFcbiAgICAgICAgc3VibmV0czogaXNQcm9kXG4gICAgICAgICAgPyB7IHN1Ym5ldFR5cGU6IGVjMi5TdWJuZXRUeXBlLlBSSVZBVEVfSVNPTEFURUQgfVxuICAgICAgICAgIDogeyBzdWJuZXRzOiBbdGhpcy52cGMuaXNvbGF0ZWRTdWJuZXRzWzBdXSB9LFxuICAgICAgICBzZWN1cml0eUdyb3VwczogW3RoaXMuc2VjcmV0c01hbmFnZXJFbmRwb2ludFNlY3VyaXR5R3JvdXBdLFxuICAgICAgICBwcml2YXRlRG5zRW5hYmxlZDogdHJ1ZSxcbiAgICAgICAgb3BlbjogZmFsc2UsXG4gICAgICB9XG4gICAgKTtcblxuICAgIC8vIENvZ25pdG8gSURQIEludGVyZmFjZSBWUEMgRW5kcG9pbnQgb25seSBpbiBwcm9kdWN0aW9uIChkZXYgcm91dGVzIENvZ25pdG8gQVBJcyB2aWEgbm9uLVZQQyBDb2duaXRvQWRtaW5GdW5jdGlvbiB0byBzYXZlIH4kMTguNzIvbW8pXG4gICAgaWYgKGlzUHJvZCkge1xuICAgICAgdGhpcy5jb2duaXRvSWRwRW5kcG9pbnRTZWN1cml0eUdyb3VwID0gbmV3IGVjMi5TZWN1cml0eUdyb3VwKFxuICAgICAgICB0aGlzLFxuICAgICAgICAnQ29nbml0b0lkcEVuZHBvaW50U2VjdXJpdHlHcm91cCcsXG4gICAgICAgIHtcbiAgICAgICAgICB2cGM6IHRoaXMudnBjLFxuICAgICAgICAgIHNlY3VyaXR5R3JvdXBOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LWNvZ25pdG8taWRwLXZwY2Utc2dgLFxuICAgICAgICAgIGRlc2NyaXB0aW9uOiAnU2VjdXJpdHkgZ3JvdXAgZm9yIENvZ25pdG8gSURQIEludGVyZmFjZSBWUEMgRW5kcG9pbnQnLFxuICAgICAgICAgIGFsbG93QWxsT3V0Ym91bmQ6IGZhbHNlLFxuICAgICAgICB9XG4gICAgICApO1xuXG4gICAgICB0aGlzLmNvZ25pdG9JZHBFbmRwb2ludFNlY3VyaXR5R3JvdXAuYWRkSW5ncmVzc1J1bGUoXG4gICAgICAgIHRoaXMubGFtYmRhU2VjdXJpdHlHcm91cCxcbiAgICAgICAgZWMyLlBvcnQudGNwKDQ0MyksXG4gICAgICAgICdBbGxvdyBIVFRQUyAoNDQzKSB0byBDb2duaXRvIElEUCBlbmRwb2ludCBmcm9tIGJhY2tlbmQgTGFtYmRhIHNlY3VyaXR5IGdyb3VwIG9ubHknXG4gICAgICApO1xuXG4gICAgICB0aGlzLmNvZ25pdG9JZHBWcGNFbmRwb2ludCA9IG5ldyBlYzIuSW50ZXJmYWNlVnBjRW5kcG9pbnQoXG4gICAgICAgIHRoaXMsXG4gICAgICAgICdDb2duaXRvSWRwVnBjRW5kcG9pbnQnLFxuICAgICAgICB7XG4gICAgICAgICAgdnBjOiB0aGlzLnZwYyxcbiAgICAgICAgICBzZXJ2aWNlOiBuZXcgZWMyLkludGVyZmFjZVZwY0VuZHBvaW50QXdzU2VydmljZSgnY29nbml0by1pZHAnKSxcbiAgICAgICAgICBzdWJuZXRzOiB7XG4gICAgICAgICAgICBzdWJuZXRUeXBlOiBlYzIuU3VibmV0VHlwZS5QUklWQVRFX0lTT0xBVEVELFxuICAgICAgICAgIH0sXG4gICAgICAgICAgc2VjdXJpdHlHcm91cHM6IFt0aGlzLmNvZ25pdG9JZHBFbmRwb2ludFNlY3VyaXR5R3JvdXBdLFxuICAgICAgICAgIHByaXZhdGVEbnNFbmFibGVkOiB0cnVlLFxuICAgICAgICAgIG9wZW46IGZhbHNlLFxuICAgICAgICB9XG4gICAgICApO1xuICAgIH1cblxuICAgIC8vIFNoYXJlZCBWUEMgY29uZmlndXJhdGlvbiBmb3IgZnV0dXJlIGRhdGFiYXNlLWNvbm5lY3RlZCBMYW1iZGEgZnVuY3Rpb25zXG4gICAgdGhpcy5kYXRhYmFzZUxhbWJkYVZwY0NvbmZpZyA9IHtcbiAgICAgIHZwYzogdGhpcy52cGMsXG4gICAgICB2cGNTdWJuZXRzOiB7XG4gICAgICAgIHN1Ym5ldFR5cGU6IGVjMi5TdWJuZXRUeXBlLlBSSVZBVEVfSVNPTEFURUQsXG4gICAgICB9LFxuICAgICAgc2VjdXJpdHlHcm91cHM6IFt0aGlzLmxhbWJkYVNlY3VyaXR5R3JvdXBdLFxuICAgIH07XG5cbiAgICAvLyAzLiBBbWF6b24gUkRTIFBvc3RncmVTUUwgd2l0aCBTZWNyZXRzIE1hbmFnZXIgYXV0by1nZW5lcmF0ZWQgY3JlZGVudGlhbHNcbiAgICBjb25zdCBkYkNyZWRlbnRpYWxzID0gcmRzLkNyZWRlbnRpYWxzLmZyb21HZW5lcmF0ZWRTZWNyZXQoJ3F1ZXVlbWl0cmFfYWRtaW4nLCB7XG4gICAgICBzZWNyZXROYW1lOiBgcXVldWVtaXRyYS8ke2Vudk5hbWV9L2RiLWNyZWRlbnRpYWxzYCxcbiAgICB9KTtcblxuICAgIHRoaXMuZGF0YWJhc2UgPSBuZXcgcmRzLkRhdGFiYXNlSW5zdGFuY2UodGhpcywgJ1F1ZXVlTWl0cmFEYXRhYmFzZScsIHtcbiAgICAgIGluc3RhbmNlSWRlbnRpZmllcjogYHF1ZXVlbWl0cmEtJHtlbnZOYW1lfS1wb3N0Z3Jlc2AsXG4gICAgICBlbmdpbmU6IHJkcy5EYXRhYmFzZUluc3RhbmNlRW5naW5lLnBvc3RncmVzKHtcbiAgICAgICAgdmVyc2lvbjogcmRzLlBvc3RncmVzRW5naW5lVmVyc2lvbi5WRVJfMTYsXG4gICAgICB9KSxcbiAgICAgIGRhdGFiYXNlTmFtZTogJ3F1ZXVlbWl0cmEnLFxuICAgICAgY3JlZGVudGlhbHM6IGRiQ3JlZGVudGlhbHMsXG4gICAgICB2cGM6IHRoaXMudnBjLFxuICAgICAgdnBjU3VibmV0czoge1xuICAgICAgICBzdWJuZXRUeXBlOiBlYzIuU3VibmV0VHlwZS5QUklWQVRFX0lTT0xBVEVELFxuICAgICAgfSxcbiAgICAgIHNlY3VyaXR5R3JvdXBzOiBbdGhpcy5yZHNTZWN1cml0eUdyb3VwXSxcbiAgICAgIHB1YmxpY2x5QWNjZXNzaWJsZTogZmFsc2UsXG4gICAgICBwb3J0OiA1NDMyLFxuICAgICAgaW5zdGFuY2VUeXBlOiBpc1Byb2RcbiAgICAgICAgPyBlYzIuSW5zdGFuY2VUeXBlLm9mKGVjMi5JbnN0YW5jZUNsYXNzLlQ0RywgZWMyLkluc3RhbmNlU2l6ZS5TTUFMTClcbiAgICAgICAgOiBlYzIuSW5zdGFuY2VUeXBlLm9mKGVjMi5JbnN0YW5jZUNsYXNzLlQ0RywgZWMyLkluc3RhbmNlU2l6ZS5NSUNSTyksXG4gICAgICBhbGxvY2F0ZWRTdG9yYWdlOiAyMCxcbiAgICAgIG1heEFsbG9jYXRlZFN0b3JhZ2U6IGlzUHJvZCA/IDEwMCA6IDMwLFxuICAgICAgc3RvcmFnZVR5cGU6IHJkcy5TdG9yYWdlVHlwZS5HUDMsXG4gICAgICBzdG9yYWdlRW5jcnlwdGVkOiB0cnVlLFxuICAgICAgbXVsdGlBejogZmFsc2UsXG4gICAgICBiYWNrdXBSZXRlbnRpb246IGNkay5EdXJhdGlvbi5kYXlzKGlzUHJvZCA/IDcgOiAxKSxcbiAgICAgIGRlbGV0aW9uUHJvdGVjdGlvbjogaXNQcm9kLFxuICAgICAgcmVtb3ZhbFBvbGljeTogaXNQcm9kID8gY2RrLlJlbW92YWxQb2xpY3kuUkVUQUlOIDogY2RrLlJlbW92YWxQb2xpY3kuREVTVFJPWSxcbiAgICAgIG1vbml0b3JpbmdJbnRlcnZhbDogY2RrLkR1cmF0aW9uLnNlY29uZHMoMCksXG4gICAgICBjbG91ZHdhdGNoTG9nc0V4cG9ydHM6IFsncG9zdGdyZXNxbCddLFxuICAgICAgY2xvdWR3YXRjaExvZ3NSZXRlbnRpb246IGlzUHJvZFxuICAgICAgICA/IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfTU9OVEhcbiAgICAgICAgOiBsb2dzLlJldGVudGlvbkRheXMuT05FX1dFRUssXG4gICAgfSk7XG5cbiAgICAvLyA0LiBBbWF6b24gQ29nbml0byBVc2VyIFBvb2wsIEFwcCBDbGllbnQsIGFuZCBSQkFDIEdyb3Vwc1xuICAgIHRoaXMudXNlclBvb2wgPSBuZXcgY29nbml0by5Vc2VyUG9vbCh0aGlzLCAnUXVldWVNaXRyYVVzZXJQb29sJywge1xuICAgICAgdXNlclBvb2xOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LXVzZXJzYCxcbiAgICAgIHNlbGZTaWduVXBFbmFibGVkOiB0cnVlLFxuICAgICAgc2lnbkluQWxpYXNlczoge1xuICAgICAgICBlbWFpbDogdHJ1ZSxcbiAgICAgIH0sXG4gICAgICBhdXRvVmVyaWZ5OiB7XG4gICAgICAgIGVtYWlsOiB0cnVlLFxuICAgICAgfSxcbiAgICAgIHN0YW5kYXJkQXR0cmlidXRlczoge1xuICAgICAgICBlbWFpbDogeyByZXF1aXJlZDogdHJ1ZSwgbXV0YWJsZTogdHJ1ZSB9LFxuICAgICAgICBmdWxsbmFtZTogeyByZXF1aXJlZDogdHJ1ZSwgbXV0YWJsZTogdHJ1ZSB9LFxuICAgICAgICBwaG9uZU51bWJlcjogeyByZXF1aXJlZDogZmFsc2UsIG11dGFibGU6IHRydWUgfSxcbiAgICAgIH0sXG4gICAgICBwYXNzd29yZFBvbGljeToge1xuICAgICAgICBtaW5MZW5ndGg6IDgsXG4gICAgICAgIHJlcXVpcmVMb3dlcmNhc2U6IHRydWUsXG4gICAgICAgIHJlcXVpcmVVcHBlcmNhc2U6IHRydWUsXG4gICAgICAgIHJlcXVpcmVEaWdpdHM6IHRydWUsXG4gICAgICAgIHJlcXVpcmVTeW1ib2xzOiB0cnVlLFxuICAgICAgfSxcbiAgICAgIGFjY291bnRSZWNvdmVyeTogY29nbml0by5BY2NvdW50UmVjb3ZlcnkuRU1BSUxfT05MWSxcbiAgICAgIHJlbW92YWxQb2xpY3k6IGlzUHJvZCA/IGNkay5SZW1vdmFsUG9saWN5LlJFVEFJTiA6IGNkay5SZW1vdmFsUG9saWN5LkRFU1RST1ksXG4gICAgfSk7XG5cbiAgICB0aGlzLnVzZXJQb29sQ2xpZW50ID0gdGhpcy51c2VyUG9vbC5hZGRDbGllbnQoJ1F1ZXVlTWl0cmFXZWJDbGllbnQnLCB7XG4gICAgICB1c2VyUG9vbENsaWVudE5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0td2ViLWNsaWVudGAsXG4gICAgICBhdXRoRmxvd3M6IHtcbiAgICAgICAgdXNlclBhc3N3b3JkOiB0cnVlLFxuICAgICAgICB1c2VyU3JwOiB0cnVlLFxuICAgICAgfSxcbiAgICAgIGdlbmVyYXRlU2VjcmV0OiBmYWxzZSxcbiAgICAgIHByZXZlbnRVc2VyRXhpc3RlbmNlRXJyb3JzOiB0cnVlLFxuICAgICAgYWNjZXNzVG9rZW5WYWxpZGl0eTogY2RrLkR1cmF0aW9uLmhvdXJzKDEpLFxuICAgICAgaWRUb2tlblZhbGlkaXR5OiBjZGsuRHVyYXRpb24uaG91cnMoMSksXG4gICAgICByZWZyZXNoVG9rZW5WYWxpZGl0eTogY2RrLkR1cmF0aW9uLmRheXMoMzApLFxuICAgIH0pO1xuXG4gICAgbmV3IGNvZ25pdG8uQ2ZuVXNlclBvb2xHcm91cCh0aGlzLCAnQWRtaW5Hcm91cCcsIHtcbiAgICAgIHVzZXJQb29sSWQ6IHRoaXMudXNlclBvb2wudXNlclBvb2xJZCxcbiAgICAgIGdyb3VwTmFtZTogJ0FETUlOJyxcbiAgICAgIGRlc2NyaXB0aW9uOiAnUXVldWVNaXRyYSBwbGF0Zm9ybSBhZG1pbmlzdHJhdG9ycyAoY29udHJvbGxlZCBhc3NpZ25tZW50IG9ubHkpJyxcbiAgICAgIHByZWNlZGVuY2U6IDEsXG4gICAgfSk7XG5cbiAgICBuZXcgY29nbml0by5DZm5Vc2VyUG9vbEdyb3VwKHRoaXMsICdPZmZpY2VyR3JvdXAnLCB7XG4gICAgICB1c2VyUG9vbElkOiB0aGlzLnVzZXJQb29sLnVzZXJQb29sSWQsXG4gICAgICBncm91cE5hbWU6ICdPRkZJQ0VSJyxcbiAgICAgIGRlc2NyaXB0aW9uOiAnUHVibGljIHNlcnZpY2UgZmFjaWxpdHkgb2ZmaWNlcnMgbWFuYWdpbmcgcXVldWVzIGFuZCBjb3VudGVycycsXG4gICAgICBwcmVjZWRlbmNlOiAyLFxuICAgIH0pO1xuXG4gICAgbmV3IGNvZ25pdG8uQ2ZuVXNlclBvb2xHcm91cCh0aGlzLCAnQ2l0aXplbkdyb3VwJywge1xuICAgICAgdXNlclBvb2xJZDogdGhpcy51c2VyUG9vbC51c2VyUG9vbElkLFxuICAgICAgZ3JvdXBOYW1lOiAnQ0lUSVpFTicsXG4gICAgICBkZXNjcmlwdGlvbjogJ0NpdGl6ZW5zIGRpc2NvdmVyaW5nIGZhY2lsaXRpZXMgYW5kIGJvb2tpbmcgZGlnaXRhbCB0b2tlbnMnLFxuICAgICAgcHJlY2VkZW5jZTogMyxcbiAgICB9KTtcblxuICAgIC8vIDUuIEFXUyBMYW1iZGEg4oCUIEhlYWx0aCBDaGVjayBGdW5jdGlvbiAoTm9kZS5qcyAyMiwgQ2xvdWRXYXRjaCBMb2dzKVxuICAgIGNvbnN0IGhlYWx0aExvZ0dyb3VwID0gbmV3IGxvZ3MuTG9nR3JvdXAodGhpcywgJ0hlYWx0aENoZWNrTG9nR3JvdXAnLCB7XG4gICAgICBsb2dHcm91cE5hbWU6IGAvYXdzL2xhbWJkYS9xdWV1ZW1pdHJhLSR7ZW52TmFtZX0taGVhbHRoYCxcbiAgICAgIHJldGVudGlvbjogaXNQcm9kID8gbG9ncy5SZXRlbnRpb25EYXlzLk9ORV9NT05USCA6IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfV0VFSyxcbiAgICAgIHJlbW92YWxQb2xpY3k6IGNkay5SZW1vdmFsUG9saWN5LkRFU1RST1ksXG4gICAgfSk7XG5cbiAgICBjb25zdCByZXBvUm9vdCA9IHBhdGguam9pbihfX2Rpcm5hbWUsICcuLi8uLicpO1xuICAgIGNvbnN0IGJhY2tlbmRSb290ID0gcGF0aC5qb2luKHJlcG9Sb290LCAnYmFja2VuZCcpO1xuICAgIGNvbnN0IGRlcHNMb2NrRmlsZVBhdGggPSBwYXRoLmpvaW4ocmVwb1Jvb3QsICdwYWNrYWdlLWxvY2suanNvbicpO1xuICAgIGNvbnN0IGNlcnRGaWxlUGF0aCA9IHBhdGguam9pbihiYWNrZW5kUm9vdCwgJ2NlcnRzL3Jkcy1nbG9iYWwtYnVuZGxlLnBlbScpLnJlcGxhY2UoL1xcXFwvZywgJy8nKTtcblxuICAgIGNvbnN0IGJhc2VCdW5kbGluZzogbm9kZWpzLkJ1bmRsaW5nT3B0aW9ucyA9IHtcbiAgICAgIGZvcm1hdDogbm9kZWpzLk91dHB1dEZvcm1hdC5DSlMsXG4gICAgICB0YXJnZXQ6ICdub2RlMjInLFxuICAgICAgbWluaWZ5OiB0cnVlLFxuICAgICAgc291cmNlTWFwOiBmYWxzZSxcbiAgICAgIGV4dGVybmFsTW9kdWxlczogWydwZy1uYXRpdmUnXSxcbiAgICB9O1xuXG4gICAgY29uc3QgZGJCdW5kbGluZzogbm9kZWpzLkJ1bmRsaW5nT3B0aW9ucyA9IHtcbiAgICAgIC4uLmJhc2VCdW5kbGluZyxcbiAgICAgIGNvbW1hbmRIb29rczoge1xuICAgICAgICBiZWZvcmVCdW5kbGluZzogKCkgPT4gW10sXG4gICAgICAgIGJlZm9yZUluc3RhbGw6ICgpID0+IFtdLFxuICAgICAgICBhZnRlckJ1bmRsaW5nOiAoX2lucHV0RGlyOiBzdHJpbmcsIG91dHB1dERpcjogc3RyaW5nKSA9PiB7XG4gICAgICAgICAgY29uc3QgZGVzdERpciA9IHBhdGguam9pbihvdXRwdXREaXIsICdjZXJ0cycpLnJlcGxhY2UoL1xcXFwvZywgJy8nKTtcbiAgICAgICAgICBjb25zdCBkZXN0RmlsZSA9IHBhdGguam9pbihkZXN0RGlyLCAncmRzLWdsb2JhbC1idW5kbGUucGVtJykucmVwbGFjZSgvXFxcXC9nLCAnLycpO1xuICAgICAgICAgIHJldHVybiBbXG4gICAgICAgICAgICBgbm9kZSAtZSBcImNvbnN0IGZzPXJlcXVpcmUoJ2ZzJyk7ZnMubWtkaXJTeW5jKCcke2Rlc3REaXJ9Jyx7cmVjdXJzaXZlOnRydWV9KTtmcy5jb3B5RmlsZVN5bmMoJyR7Y2VydEZpbGVQYXRofScsJyR7ZGVzdEZpbGV9Jyk7XCJgLFxuICAgICAgICAgIF07XG4gICAgICAgIH0sXG4gICAgICB9LFxuICAgIH07XG5cbiAgICB0aGlzLmhlYWx0aENoZWNrRnVuY3Rpb24gPSBuZXcgbm9kZWpzLk5vZGVqc0Z1bmN0aW9uKHRoaXMsICdIZWFsdGhDaGVja0Z1bmN0aW9uJywge1xuICAgICAgZnVuY3Rpb25OYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LWhlYWx0aGAsXG4gICAgICBydW50aW1lOiBsYW1iZGEuUnVudGltZS5OT0RFSlNfMjJfWCxcbiAgICAgIHByb2plY3RSb290OiByZXBvUm9vdCxcbiAgICAgIGRlcHNMb2NrRmlsZVBhdGgsXG4gICAgICBlbnRyeTogcGF0aC5qb2luKGJhY2tlbmRSb290LCAnc3JjL2hhbmRsZXJzL2hlYWx0aC50cycpLFxuICAgICAgaGFuZGxlcjogJ2hhbmRsZXInLFxuICAgICAgYnVuZGxpbmc6IGJhc2VCdW5kbGluZyxcbiAgICAgIHRpbWVvdXQ6IGNkay5EdXJhdGlvbi5zZWNvbmRzKDEwKSxcbiAgICAgIG1lbW9yeVNpemU6IDI1NixcbiAgICAgIGxvZ0dyb3VwOiBoZWFsdGhMb2dHcm91cCxcbiAgICAgIGVudmlyb25tZW50OiB7XG4gICAgICAgIE5PREVfRU5WOiBpc1Byb2QgPyAncHJvZHVjdGlvbicgOiAnZGV2ZWxvcG1lbnQnLFxuICAgICAgICBBV1NfTk9ERUpTX0NPTk5FQ1RJT05fUkVVU0VfRU5BQkxFRDogJzEnLFxuICAgICAgfSxcbiAgICB9KTtcblxuICAgIC8vIDYuIEFtYXpvbiBBUEkgR2F0ZXdheSBIVFRQIEFQSSArIENvZ25pdG8gSldUIEF1dGhvcml6ZXJcbiAgICBjb25zdCBjb250ZXh0T3JpZ2luc1JhdyA9IHRoaXMubm9kZS50cnlHZXRDb250ZXh0KCdhbGxvd2VkT3JpZ2lucycpIGFzIHN0cmluZyB8IHVuZGVmaW5lZDtcbiAgICBjb25zdCBjb250ZXh0T3JpZ2lucyA9IGNvbnRleHRPcmlnaW5zUmF3XG4gICAgICA/IGNvbnRleHRPcmlnaW5zUmF3XG4gICAgICAgICAgLnNwbGl0KCcsJylcbiAgICAgICAgICAubWFwKChvKSA9PiBvLnRyaW0oKSlcbiAgICAgICAgICAuZmlsdGVyKEJvb2xlYW4pXG4gICAgICA6IHVuZGVmaW5lZDtcblxuICAgIGNvbnN0IGNvcnNPcmlnaW5zID0gaXNQcm9kID8gKHByb3BzPy5hbGxvd2VkT3JpZ2lucyA/PyBjb250ZXh0T3JpZ2lucykgOiBbJ2h0dHA6Ly9sb2NhbGhvc3Q6NTE3MyddO1xuXG4gICAgaWYgKGlzUHJvZCkge1xuICAgICAgaWYgKCFjb3JzT3JpZ2lucyB8fCBjb3JzT3JpZ2lucy5sZW5ndGggPT09IDApIHtcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKFxuICAgICAgICAgICdQcm9kdWN0aW9uIGRlcGxveW1lbnQgcmVxdWlyZXMgZXhwbGljaXQgYWxsb3dlZE9yaWdpbnMgdmlhIHN0YWNrIHByb3BzIG9yIGAtYyBhbGxvd2VkT3JpZ2lucz1odHRwczovL3lvdXItZG9tYWluYC4nXG4gICAgICAgICk7XG4gICAgICB9XG4gICAgICBmb3IgKGNvbnN0IG9yaWdpbiBvZiBjb3JzT3JpZ2lucykge1xuICAgICAgICBjb25zdCBsb3dlciA9IG9yaWdpbi50b0xvd2VyQ2FzZSgpO1xuICAgICAgICBpZiAoXG4gICAgICAgICAgIWxvd2VyLnN0YXJ0c1dpdGgoJ2h0dHBzOi8vJykgfHxcbiAgICAgICAgICBsb3dlci5pbmNsdWRlcygnbG9jYWxob3N0JykgfHxcbiAgICAgICAgICBsb3dlci5pbmNsdWRlcygnMTI3LjAuMC4xJykgfHxcbiAgICAgICAgICBsb3dlci5pbmNsdWRlcygnZXhhbXBsZS5jb20nKVxuICAgICAgICApIHtcbiAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoXG4gICAgICAgICAgICBgSW52YWxpZCBwcm9kdWN0aW9uIENPUlMgb3JpZ2luIFwiJHtvcmlnaW59XCI6IG11c3QgYmUgYSBub24tcGxhY2Vob2xkZXIgaHR0cHM6Ly8gZG9tYWluLmBcbiAgICAgICAgICApO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfVxuXG4gICAgdGhpcy5odHRwQXBpID0gbmV3IGFwaWd3djIuSHR0cEFwaSh0aGlzLCAnUXVldWVNaXRyYUh0dHBBcGknLCB7XG4gICAgICBhcGlOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LWh0dHAtYXBpYCxcbiAgICAgIGRlc2NyaXB0aW9uOiAnUXVldWVNaXRyYSBIVFRQIEFQSScsXG4gICAgICBjb3JzUHJlZmxpZ2h0OiB7XG4gICAgICAgIGFsbG93T3JpZ2luczogY29yc09yaWdpbnMsXG4gICAgICAgIGFsbG93TWV0aG9kczogW1xuICAgICAgICAgIGFwaWd3djIuQ29yc0h0dHBNZXRob2QuR0VULFxuICAgICAgICAgIGFwaWd3djIuQ29yc0h0dHBNZXRob2QuUE9TVCxcbiAgICAgICAgICBhcGlnd3YyLkNvcnNIdHRwTWV0aG9kLlBVVCxcbiAgICAgICAgICBhcGlnd3YyLkNvcnNIdHRwTWV0aG9kLlBBVENILFxuICAgICAgICAgIGFwaWd3djIuQ29yc0h0dHBNZXRob2QuREVMRVRFLFxuICAgICAgICAgIGFwaWd3djIuQ29yc0h0dHBNZXRob2QuT1BUSU9OUyxcbiAgICAgICAgXSxcbiAgICAgICAgYWxsb3dIZWFkZXJzOiBbJ0NvbnRlbnQtVHlwZScsICdBdXRob3JpemF0aW9uJ10sXG4gICAgICAgIG1heEFnZTogY2RrLkR1cmF0aW9uLmhvdXJzKDEpLFxuICAgICAgfSxcbiAgICB9KTtcblxuICAgIC8vIFByZXBhcmVkIEpXVCBhdXRob3JpemVyIGZvciBwcm90ZWN0ZWQgcm91dGVzXG4gICAgY29uc3Qgand0QXV0aG9yaXplciA9IG5ldyBIdHRwVXNlclBvb2xBdXRob3JpemVyKFxuICAgICAgJ1F1ZXVlTWl0cmFKd3RBdXRob3JpemVyJyxcbiAgICAgIHRoaXMudXNlclBvb2wsXG4gICAgICB7XG4gICAgICAgIHVzZXJQb29sQ2xpZW50czogW3RoaXMudXNlclBvb2xDbGllbnRdLFxuICAgICAgICBhdXRob3JpemVyTmFtZTogYHF1ZXVlbWl0cmEtJHtlbnZOYW1lfS1jb2duaXRvLWp3dGAsXG4gICAgICB9XG4gICAgKTtcblxuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9oZWFsdGgnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IG5ldyBIdHRwTGFtYmRhSW50ZWdyYXRpb24oJ0hlYWx0aENoZWNrSW50ZWdyYXRpb24nLCB0aGlzLmhlYWx0aENoZWNrRnVuY3Rpb24pLFxuICAgIH0pO1xuXG4gICAgLy8gQWNjb3VudCwgT2ZmaWNlciwgYW5kIEFkbWluIExhbWJkYSBGdW5jdGlvbnMgKFZQQy1hdHRhY2hlZCBmb3IgUkRTICYgU2VjcmV0cyBNYW5hZ2VyIFZQQ0UgYWNjZXNzKVxuICAgIGNvbnN0IGNvbW1vbkRiRW52OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0ge1xuICAgICAgTk9ERV9FTlY6IGlzUHJvZCA/ICdwcm9kdWN0aW9uJyA6ICdkZXZlbG9wbWVudCcsXG4gICAgICBBV1NfTk9ERUpTX0NPTk5FQ1RJT05fUkVVU0VfRU5BQkxFRDogJzEnLFxuICAgICAgREFUQUJBU0VfU0VDUkVUX0FSTjogdGhpcy5kYXRhYmFzZS5zZWNyZXQ/LnNlY3JldEFybiA/PyAnJyxcbiAgICAgIENPR05JVE9fVVNFUl9QT09MX0lEOiB0aGlzLnVzZXJQb29sLnVzZXJQb29sSWQsXG4gICAgICBDT0dOSVRPX0NMSUVOVF9JRDogdGhpcy51c2VyUG9vbENsaWVudC51c2VyUG9vbENsaWVudElkLFxuICAgIH07XG5cbiAgICBjb25zdCBpbnRlcm5hbFN5bmNTZWNyZXQgPSBuZXcgc2VjcmV0c21hbmFnZXIuU2VjcmV0KHRoaXMsICdJbnRlcm5hbFN5bmNTZWNyZXQnLCB7XG4gICAgICBzZWNyZXROYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LWludGVybmFsLWNvZ25pdG8tc3luY2AsXG4gICAgICBkZXNjcmlwdGlvbjogJ0hNQUMgc2lnbmluZyBrZXkgZm9yIEFkbWluRnVuY3Rpb24gLT4gQ29nbml0b0FkbWluRnVuY3Rpb24gYXV0aG9yaXphdGlvbiB0aWNrZXRzJyxcbiAgICAgIGdlbmVyYXRlU2VjcmV0U3RyaW5nOiB7XG4gICAgICAgIHBhc3N3b3JkTGVuZ3RoOiA0OCxcbiAgICAgICAgZXhjbHVkZVB1bmN0dWF0aW9uOiB0cnVlLFxuICAgICAgfSxcbiAgICAgIHJlbW92YWxQb2xpY3k6IGlzUHJvZCA/IGNkay5SZW1vdmFsUG9saWN5LlJFVEFJTiA6IGNkay5SZW1vdmFsUG9saWN5LkRFU1RST1ksXG4gICAgfSk7XG5cbiAgICBjb25zdCBjcmVhdGVBcGlMYW1iZGEgPSAoXG4gICAgICBpZFByZWZpeDogc3RyaW5nLFxuICAgICAgbmFtZVN1ZmZpeDogc3RyaW5nLFxuICAgICAgZW50cnlSZWxhdGl2ZVBhdGg6IHN0cmluZyxcbiAgICAgIHRpbWVvdXQ6IGNkay5EdXJhdGlvbiA9IGNkay5EdXJhdGlvbi5zZWNvbmRzKDE1KVxuICAgICkgPT4ge1xuICAgICAgY29uc3QgbG9nR3JvdXAgPSBuZXcgbG9ncy5Mb2dHcm91cCh0aGlzLCBgJHtpZFByZWZpeH1Mb2dHcm91cGAsIHtcbiAgICAgICAgbG9nR3JvdXBOYW1lOiBgL2F3cy9sYW1iZGEvcXVldWVtaXRyYS0ke2Vudk5hbWV9LSR7bmFtZVN1ZmZpeH1gLFxuICAgICAgICByZXRlbnRpb246IGlzUHJvZCA/IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfTU9OVEggOiBsb2dzLlJldGVudGlvbkRheXMuT05FX1dFRUssXG4gICAgICAgIHJlbW92YWxQb2xpY3k6IGNkay5SZW1vdmFsUG9saWN5LkRFU1RST1ksXG4gICAgICB9KTtcblxuICAgICAgY29uc3QgZm4gPSBuZXcgbm9kZWpzLk5vZGVqc0Z1bmN0aW9uKHRoaXMsIGAke2lkUHJlZml4fUZ1bmN0aW9uYCwge1xuICAgICAgICBmdW5jdGlvbk5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tJHtuYW1lU3VmZml4fWAsXG4gICAgICAgIHJ1bnRpbWU6IGxhbWJkYS5SdW50aW1lLk5PREVKU18yMl9YLFxuICAgICAgICBwcm9qZWN0Um9vdDogcmVwb1Jvb3QsXG4gICAgICAgIGRlcHNMb2NrRmlsZVBhdGgsXG4gICAgICAgIGVudHJ5OiBwYXRoLmpvaW4oYmFja2VuZFJvb3QsIGVudHJ5UmVsYXRpdmVQYXRoKSxcbiAgICAgICAgaGFuZGxlcjogJ2hhbmRsZXInLFxuICAgICAgICBidW5kbGluZzogZGJCdW5kbGluZyxcbiAgICAgICAgdGltZW91dCxcbiAgICAgICAgbWVtb3J5U2l6ZTogMjU2LFxuICAgICAgICBsb2dHcm91cCxcbiAgICAgICAgdnBjOiB0aGlzLmRhdGFiYXNlTGFtYmRhVnBjQ29uZmlnLnZwYyxcbiAgICAgICAgdnBjU3VibmV0czogdGhpcy5kYXRhYmFzZUxhbWJkYVZwY0NvbmZpZy52cGNTdWJuZXRzLFxuICAgICAgICBzZWN1cml0eUdyb3VwczogdGhpcy5kYXRhYmFzZUxhbWJkYVZwY0NvbmZpZy5zZWN1cml0eUdyb3VwcyxcbiAgICAgICAgZW52aXJvbm1lbnQ6IHtcbiAgICAgICAgICAuLi5jb21tb25EYkVudixcbiAgICAgICAgICBEQVRBQkFTRV9TU0xfQ0FfUEFUSDogJy92YXIvdGFzay9jZXJ0cy9yZHMtZ2xvYmFsLWJ1bmRsZS5wZW0nLFxuICAgICAgICB9LFxuICAgICAgfSk7XG5cbiAgICAgIHRoaXMuZGF0YWJhc2Uuc2VjcmV0Py5ncmFudFJlYWQoZm4pO1xuICAgICAgcmV0dXJuIGZuO1xuICAgIH07XG5cbiAgICBjb25zdCBtaWdyYXRpb25zU291cmNlRGlyID0gcGF0aC5qb2luKGJhY2tlbmRSb290LCAnbWlncmF0aW9ucycpLnJlcGxhY2UoL1xcXFwvZywgJy8nKTtcbiAgICBjb25zdCBtaWdyYXRpb25CdW5kbGluZzogbm9kZWpzLkJ1bmRsaW5nT3B0aW9ucyA9IHtcbiAgICAgIC4uLmJhc2VCdW5kbGluZyxcbiAgICAgIGNvbW1hbmRIb29rczoge1xuICAgICAgICBiZWZvcmVCdW5kbGluZzogKCkgPT4gW10sXG4gICAgICAgIGJlZm9yZUluc3RhbGw6ICgpID0+IFtdLFxuICAgICAgICBhZnRlckJ1bmRsaW5nOiAoX2lucHV0RGlyOiBzdHJpbmcsIG91dHB1dERpcjogc3RyaW5nKSA9PiB7XG4gICAgICAgICAgY29uc3QgY2VydHNEaXIgPSBwYXRoLmpvaW4ob3V0cHV0RGlyLCAnY2VydHMnKS5yZXBsYWNlKC9cXFxcL2csICcvJyk7XG4gICAgICAgICAgY29uc3QgY2VydHNGaWxlID0gcGF0aC5qb2luKGNlcnRzRGlyLCAncmRzLWdsb2JhbC1idW5kbGUucGVtJykucmVwbGFjZSgvXFxcXC9nLCAnLycpO1xuICAgICAgICAgIGNvbnN0IG1pZ3JhdGlvbnNEZXN0RGlyID0gcGF0aC5qb2luKG91dHB1dERpciwgJ21pZ3JhdGlvbnMnKS5yZXBsYWNlKC9cXFxcL2csICcvJyk7XG4gICAgICAgICAgcmV0dXJuIFtcbiAgICAgICAgICAgIGBub2RlIC1lIFwiY29uc3QgZnM9cmVxdWlyZSgnZnMnKSxwYXRoPXJlcXVpcmUoJ3BhdGgnKTtmcy5ta2RpclN5bmMoJyR7Y2VydHNEaXJ9Jyx7cmVjdXJzaXZlOnRydWV9KTtmcy5jb3B5RmlsZVN5bmMoJyR7Y2VydEZpbGVQYXRofScsJyR7Y2VydHNGaWxlfScpO2ZzLm1rZGlyU3luYygnJHttaWdyYXRpb25zRGVzdERpcn0nLHtyZWN1cnNpdmU6dHJ1ZX0pO2Zvcihjb25zdCBmIG9mIGZzLnJlYWRkaXJTeW5jKCcke21pZ3JhdGlvbnNTb3VyY2VEaXJ9Jykpe2lmKGYuZW5kc1dpdGgoJy5zcWwnKSlmcy5jb3B5RmlsZVN5bmMocGF0aC5qb2luKCcke21pZ3JhdGlvbnNTb3VyY2VEaXJ9JyxmKSxwYXRoLmpvaW4oJyR7bWlncmF0aW9uc0Rlc3REaXJ9JyxmKSk7fVwiYCxcbiAgICAgICAgICBdO1xuICAgICAgICB9LFxuICAgICAgfSxcbiAgICB9O1xuXG4gICAgLy8gVGVtcG9yYXJ5IG9uZS10aW1lIGluLVZQQyBMYW1iZGEgZm9yIGFwcGx5aW5nIFNRTCBtaWdyYXRpb25zIDAwMS0wMDYgKHJlbW92ZSBhZnRlciBtaWdyYXRpb24pXG4gICAgY29uc3QgdGVtcE1pZ3JhdGlvbkxvZ0dyb3VwID0gbmV3IGxvZ3MuTG9nR3JvdXAodGhpcywgJ1RlbXBEYXRhYmFzZU1pZ3JhdGlvbkxvZ0dyb3VwJywge1xuICAgICAgbG9nR3JvdXBOYW1lOiBgL2F3cy9sYW1iZGEvcXVldWVtaXRyYS0ke2Vudk5hbWV9LXRlbXAtZGItbWlncmF0aW9uYCxcbiAgICAgIHJldGVudGlvbjogbG9ncy5SZXRlbnRpb25EYXlzLk9ORV9XRUVLLFxuICAgICAgcmVtb3ZhbFBvbGljeTogY2RrLlJlbW92YWxQb2xpY3kuREVTVFJPWSxcbiAgICB9KTtcblxuICAgIGNvbnN0IHRlbXBNaWdyYXRpb25GdW5jdGlvbiA9IG5ldyBub2RlanMuTm9kZWpzRnVuY3Rpb24odGhpcywgJ1RlbXBEYXRhYmFzZU1pZ3JhdGlvbkZ1bmN0aW9uJywge1xuICAgICAgZnVuY3Rpb25OYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LXRlbXAtZGItbWlncmF0aW9uYCxcbiAgICAgIGRlc2NyaXB0aW9uOiAnVEVNUE9SQVJZOiBPbmUtdGltZSBpbi1WUEMgUG9zdGdyZVNRTCBtaWdyYXRpb24gcnVubmVyIChyZW1vdmUgYWZ0ZXIgbWlncmF0aW9ucyAwMDEtMDA2KScsXG4gICAgICBydW50aW1lOiBsYW1iZGEuUnVudGltZS5OT0RFSlNfMjJfWCxcbiAgICAgIHByb2plY3RSb290OiByZXBvUm9vdCxcbiAgICAgIGRlcHNMb2NrRmlsZVBhdGgsXG4gICAgICBlbnRyeTogcGF0aC5qb2luKGJhY2tlbmRSb290LCAnc3JjL2hhbmRsZXJzL21pZ3JhdGlvbi50cycpLFxuICAgICAgaGFuZGxlcjogJ2hhbmRsZXInLFxuICAgICAgYnVuZGxpbmc6IG1pZ3JhdGlvbkJ1bmRsaW5nLFxuICAgICAgdGltZW91dDogY2RrLkR1cmF0aW9uLm1pbnV0ZXMoMiksXG4gICAgICBtZW1vcnlTaXplOiAyNTYsXG4gICAgICBsb2dHcm91cDogdGVtcE1pZ3JhdGlvbkxvZ0dyb3VwLFxuICAgICAgdnBjOiB0aGlzLmRhdGFiYXNlTGFtYmRhVnBjQ29uZmlnLnZwYyxcbiAgICAgIHZwY1N1Ym5ldHM6IHRoaXMuZGF0YWJhc2VMYW1iZGFWcGNDb25maWcudnBjU3VibmV0cyxcbiAgICAgIHNlY3VyaXR5R3JvdXBzOiB0aGlzLmRhdGFiYXNlTGFtYmRhVnBjQ29uZmlnLnNlY3VyaXR5R3JvdXBzLFxuICAgICAgZW52aXJvbm1lbnQ6IHtcbiAgICAgICAgTk9ERV9FTlY6IGlzUHJvZCA/ICdwcm9kdWN0aW9uJyA6ICdkZXZlbG9wbWVudCcsXG4gICAgICAgIEFXU19OT0RFSlNfQ09OTkVDVElPTl9SRVVTRV9FTkFCTEVEOiAnMScsXG4gICAgICAgIERBVEFCQVNFX1NFQ1JFVF9BUk46IHRoaXMuZGF0YWJhc2Uuc2VjcmV0Py5zZWNyZXRBcm4gPz8gJycsXG4gICAgICAgIERBVEFCQVNFX1NTTF9DQV9QQVRIOiAnL3Zhci90YXNrL2NlcnRzL3Jkcy1nbG9iYWwtYnVuZGxlLnBlbScsXG4gICAgICAgIE1JR1JBVElPTlNfRElSOiAnL3Zhci90YXNrL21pZ3JhdGlvbnMnLFxuICAgICAgfSxcbiAgICB9KTtcblxuICAgIGlmICh0aGlzLmRhdGFiYXNlLnNlY3JldCkge1xuICAgICAgdGVtcE1pZ3JhdGlvbkZ1bmN0aW9uLmFkZFRvUm9sZVBvbGljeShcbiAgICAgICAgbmV3IGlhbS5Qb2xpY3lTdGF0ZW1lbnQoe1xuICAgICAgICAgIGFjdGlvbnM6IFsnc2VjcmV0c21hbmFnZXI6R2V0U2VjcmV0VmFsdWUnXSxcbiAgICAgICAgICByZXNvdXJjZXM6IFt0aGlzLmRhdGFiYXNlLnNlY3JldC5zZWNyZXRBcm5dLFxuICAgICAgICB9KVxuICAgICAgKTtcbiAgICB9XG5cbiAgICAvLyBUZW1wb3Jhcnkgb25lLXRpbWUgaW4tVlBDIExhbWJkYSBmb3IgYm9vdHN0cmFwcGluZyB0aGUgZmlyc3QgQURNSU4gdXNlciBpbiBQb3N0Z3JlU1FMIChyZW1vdmUgYWZ0ZXIgYm9vdHN0cmFwKVxuICAgIGNvbnN0IHRlbXBBZG1pbkJvb3RzdHJhcExvZ0dyb3VwID0gbmV3IGxvZ3MuTG9nR3JvdXAodGhpcywgJ1RlbXBBZG1pbkJvb3RzdHJhcExvZ0dyb3VwJywge1xuICAgICAgbG9nR3JvdXBOYW1lOiBgL2F3cy9sYW1iZGEvcXVldWVtaXRyYS0ke2Vudk5hbWV9LXRlbXAtYWRtaW4tYm9vdHN0cmFwYCxcbiAgICAgIHJldGVudGlvbjogbG9ncy5SZXRlbnRpb25EYXlzLk9ORV9XRUVLLFxuICAgICAgcmVtb3ZhbFBvbGljeTogY2RrLlJlbW92YWxQb2xpY3kuREVTVFJPWSxcbiAgICB9KTtcblxuICAgIGNvbnN0IHRlbXBBZG1pbkJvb3RzdHJhcEZ1bmN0aW9uID0gbmV3IG5vZGVqcy5Ob2RlanNGdW5jdGlvbihcbiAgICAgIHRoaXMsXG4gICAgICAnVGVtcEFkbWluQm9vdHN0cmFwRnVuY3Rpb24nLFxuICAgICAge1xuICAgICAgICBmdW5jdGlvbk5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tdGVtcC1hZG1pbi1ib290c3RyYXBgLFxuICAgICAgICBkZXNjcmlwdGlvbjpcbiAgICAgICAgICAnVEVNUE9SQVJZOiBPbmUtdGltZSBpbi1WUEMgUG9zdGdyZVNRTCBpbml0aWFsIEFETUlOIGJvb3RzdHJhcCBydW5uZXIgKHJlbW92ZSBhZnRlciBib290c3RyYXApJyxcbiAgICAgICAgcnVudGltZTogbGFtYmRhLlJ1bnRpbWUuTk9ERUpTXzIyX1gsXG4gICAgICAgIHByb2plY3RSb290OiByZXBvUm9vdCxcbiAgICAgICAgZGVwc0xvY2tGaWxlUGF0aCxcbiAgICAgICAgZW50cnk6IHBhdGguam9pbihiYWNrZW5kUm9vdCwgJ3NyYy9oYW5kbGVycy9ib290c3RyYXBBZG1pbi50cycpLFxuICAgICAgICBoYW5kbGVyOiAnaGFuZGxlcicsXG4gICAgICAgIGJ1bmRsaW5nOiBkYkJ1bmRsaW5nLFxuICAgICAgICB0aW1lb3V0OiBjZGsuRHVyYXRpb24ubWludXRlcygyKSxcbiAgICAgICAgbWVtb3J5U2l6ZTogMjU2LFxuICAgICAgICBsb2dHcm91cDogdGVtcEFkbWluQm9vdHN0cmFwTG9nR3JvdXAsXG4gICAgICAgIHZwYzogdGhpcy5kYXRhYmFzZUxhbWJkYVZwY0NvbmZpZy52cGMsXG4gICAgICAgIHZwY1N1Ym5ldHM6IHRoaXMuZGF0YWJhc2VMYW1iZGFWcGNDb25maWcudnBjU3VibmV0cyxcbiAgICAgICAgc2VjdXJpdHlHcm91cHM6IHRoaXMuZGF0YWJhc2VMYW1iZGFWcGNDb25maWcuc2VjdXJpdHlHcm91cHMsXG4gICAgICAgIGVudmlyb25tZW50OiB7XG4gICAgICAgICAgTk9ERV9FTlY6IGlzUHJvZCA/ICdwcm9kdWN0aW9uJyA6ICdkZXZlbG9wbWVudCcsXG4gICAgICAgICAgQVdTX05PREVKU19DT05ORUNUSU9OX1JFVVNFX0VOQUJMRUQ6ICcxJyxcbiAgICAgICAgICBEQVRBQkFTRV9TRUNSRVRfQVJOOiB0aGlzLmRhdGFiYXNlLnNlY3JldD8uc2VjcmV0QXJuID8/ICcnLFxuICAgICAgICAgIERBVEFCQVNFX1NTTF9DQV9QQVRIOiAnL3Zhci90YXNrL2NlcnRzL3Jkcy1nbG9iYWwtYnVuZGxlLnBlbScsXG4gICAgICAgIH0sXG4gICAgICB9XG4gICAgKTtcblxuICAgIGlmICh0aGlzLmRhdGFiYXNlLnNlY3JldCkge1xuICAgICAgdGVtcEFkbWluQm9vdHN0cmFwRnVuY3Rpb24uYWRkVG9Sb2xlUG9saWN5KFxuICAgICAgICBuZXcgaWFtLlBvbGljeVN0YXRlbWVudCh7XG4gICAgICAgICAgYWN0aW9uczogWydzZWNyZXRzbWFuYWdlcjpHZXRTZWNyZXRWYWx1ZSddLFxuICAgICAgICAgIHJlc291cmNlczogW3RoaXMuZGF0YWJhc2Uuc2VjcmV0LnNlY3JldEFybl0sXG4gICAgICAgIH0pXG4gICAgICApO1xuICAgIH1cblxuICAgIHRoaXMuYWNjb3VudEZ1bmN0aW9uID0gY3JlYXRlQXBpTGFtYmRhKCdBY2NvdW50JywgJ2FjY291bnQnLCAnc3JjL2hhbmRsZXJzL2FjY291bnQudHMnKTtcbiAgICB0aGlzLmFjY291bnRGdW5jdGlvbi5hZGRUb1JvbGVQb2xpY3koXG4gICAgICBuZXcgaWFtLlBvbGljeVN0YXRlbWVudCh7XG4gICAgICAgIGFjdGlvbnM6IFsnY29nbml0by1pZHA6QWRtaW5BZGRVc2VyVG9Hcm91cCddLFxuICAgICAgICByZXNvdXJjZXM6IFt0aGlzLnVzZXJQb29sLnVzZXJQb29sQXJuXSxcbiAgICAgIH0pXG4gICAgKTtcblxuICAgIHRoaXMub2ZmaWNlckZ1bmN0aW9uID0gY3JlYXRlQXBpTGFtYmRhKCdPZmZpY2VyJywgJ29mZmljZXInLCAnc3JjL2hhbmRsZXJzL29mZmljZXIudHMnKTtcbiAgICB0aGlzLmFkbWluRnVuY3Rpb24gPSBjcmVhdGVBcGlMYW1iZGEoJ0FkbWluJywgJ2FkbWluJywgJ3NyYy9oYW5kbGVycy9hZG1pbi50cycpO1xuICAgIC8vIEFkbWluRnVuY3Rpb24gcnVucyBpbnNpZGUgUFJJVkFURV9JU09MQVRFRCBzdWJuZXRzICgwIE5BVCk7IENvZ25pdG8gZ3JvdXAgc3luYyBpcyBoYW5kbGVkIGJ5IG5vbi1WUEMgQ29nbml0b0FkbWluRnVuY3Rpb24uXG4gICAgdGhpcy5hZG1pbkZ1bmN0aW9uLmFkZEVudmlyb25tZW50KCdTS0lQX0lOX1ZQQ19DT0dOSVRPJywgJ3RydWUnKTtcbiAgICB0aGlzLmFkbWluRnVuY3Rpb24uYWRkRW52aXJvbm1lbnQoJ0lOVEVSTkFMX1NZTkNfU0VDUkVUX0FSTicsIGludGVybmFsU3luY1NlY3JldC5zZWNyZXRBcm4pO1xuICAgIGludGVybmFsU3luY1NlY3JldC5ncmFudFJlYWQodGhpcy5hZG1pbkZ1bmN0aW9uKTtcblxuICAgIHRoaXMucHVibGljRnVuY3Rpb24gPSBjcmVhdGVBcGlMYW1iZGEoJ1B1YmxpYycsICdwdWJsaWMnLCAnc3JjL2hhbmRsZXJzL3B1YmxpYy50cycpO1xuICAgIHRoaXMuY2l0aXplbkZ1bmN0aW9uID0gY3JlYXRlQXBpTGFtYmRhKCdDaXRpemVuJywgJ2NpdGl6ZW4nLCAnc3JjL2hhbmRsZXJzL2NpdGl6ZW4udHMnKTtcbiAgICB0aGlzLm5vU2hvd0Z1bmN0aW9uID0gY3JlYXRlQXBpTGFtYmRhKCdOb1Nob3cnLCAnbm9zaG93JywgJ3NyYy9oYW5kbGVycy9ub3Nob3cudHMnKTtcbiAgICB0aGlzLmpvYnNGdW5jdGlvbiA9IGNyZWF0ZUFwaUxhbWJkYShcbiAgICAgICdKb2JzJyxcbiAgICAgICdqb2JzJyxcbiAgICAgICdzcmMvaGFuZGxlcnMvam9icy50cycsXG4gICAgICBjZGsuRHVyYXRpb24uc2Vjb25kcygzMClcbiAgICApO1xuXG4gICAgY29uc3QgYWNjb3VudEludGVncmF0aW9uID0gbmV3IEh0dHBMYW1iZGFJbnRlZ3JhdGlvbihcbiAgICAgICdBY2NvdW50SW50ZWdyYXRpb24nLFxuICAgICAgdGhpcy5hY2NvdW50RnVuY3Rpb25cbiAgICApO1xuICAgIGNvbnN0IG9mZmljZXJJbnRlZ3JhdGlvbiA9IG5ldyBIdHRwTGFtYmRhSW50ZWdyYXRpb24oXG4gICAgICAnT2ZmaWNlckludGVncmF0aW9uJyxcbiAgICAgIHRoaXMub2ZmaWNlckZ1bmN0aW9uXG4gICAgKTtcbiAgICBjb25zdCBhZG1pbkludGVncmF0aW9uID0gbmV3IEh0dHBMYW1iZGFJbnRlZ3JhdGlvbignQWRtaW5JbnRlZ3JhdGlvbicsIHRoaXMuYWRtaW5GdW5jdGlvbik7XG4gICAgY29uc3QgcHVibGljSW50ZWdyYXRpb24gPSBuZXcgSHR0cExhbWJkYUludGVncmF0aW9uKCdQdWJsaWNJbnRlZ3JhdGlvbicsIHRoaXMucHVibGljRnVuY3Rpb24pO1xuICAgIGNvbnN0IGNpdGl6ZW5JbnRlZ3JhdGlvbiA9IG5ldyBIdHRwTGFtYmRhSW50ZWdyYXRpb24oXG4gICAgICAnQ2l0aXplbkludGVncmF0aW9uJyxcbiAgICAgIHRoaXMuY2l0aXplbkZ1bmN0aW9uXG4gICAgKTtcblxuICAgIC8vIERlZGljYXRlZCBXZWF0aGVyICYgTG9jYXRpb24gTGFtYmRhIChOT1QgYXR0YWNoZWQgdG8gdGhlIGlzb2xhdGVkIERCIFZQQyBzbyBpdCBjYW4gcmVhY2ggT3Blbi1NZXRlbyAmIEFtYXpvbiBMb2NhdGlvbiBvdmVyIEhUVFBTIHdpdGhvdXQgTkFUIEdhdGV3YXkpXG4gICAgdGhpcy5yb3V0ZUNhbGN1bGF0b3IgPSBuZXcgbG9jYXRpb24uQ2ZuUm91dGVDYWxjdWxhdG9yKHRoaXMsICdRdWV1ZU1pdHJhUm91dGVDYWxjdWxhdG9yJywge1xuICAgICAgY2FsY3VsYXRvck5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tcm91dGUtY2FsY3VsYXRvcmAsXG4gICAgICBkYXRhU291cmNlOiAnRXNyaScsXG4gICAgICBwcmljaW5nUGxhbjogJ1JlcXVlc3RCYXNlZFVzYWdlJyxcbiAgICAgIGRlc2NyaXB0aW9uOiAnUXVldWVNaXRyYSBjaXRpemVuLXRvLWZhY2lsaXR5IHdpbnRlciB0cmF2ZWwgdGltZSBjYWxjdWxhdG9yJyxcbiAgICB9KTtcblxuICAgIGNvbnN0IHdlYXRoZXJMb2dHcm91cCA9IG5ldyBsb2dzLkxvZ0dyb3VwKHRoaXMsICdXZWF0aGVyTG9nR3JvdXAnLCB7XG4gICAgICBsb2dHcm91cE5hbWU6IGAvYXdzL2xhbWJkYS9xdWV1ZW1pdHJhLSR7ZW52TmFtZX0td2VhdGhlcmAsXG4gICAgICByZXRlbnRpb246IGlzUHJvZCA/IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfTU9OVEggOiBsb2dzLlJldGVudGlvbkRheXMuT05FX1dFRUssXG4gICAgICByZW1vdmFsUG9saWN5OiBjZGsuUmVtb3ZhbFBvbGljeS5ERVNUUk9ZLFxuICAgIH0pO1xuXG4gICAgdGhpcy53ZWF0aGVyRnVuY3Rpb24gPSBuZXcgbm9kZWpzLk5vZGVqc0Z1bmN0aW9uKHRoaXMsICdXZWF0aGVyRnVuY3Rpb24nLCB7XG4gICAgICBmdW5jdGlvbk5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0td2VhdGhlcmAsXG4gICAgICBydW50aW1lOiBsYW1iZGEuUnVudGltZS5OT0RFSlNfMjJfWCxcbiAgICAgIHByb2plY3RSb290OiByZXBvUm9vdCxcbiAgICAgIGRlcHNMb2NrRmlsZVBhdGgsXG4gICAgICBlbnRyeTogcGF0aC5qb2luKGJhY2tlbmRSb290LCAnc3JjL2hhbmRsZXJzL3dlYXRoZXIudHMnKSxcbiAgICAgIGhhbmRsZXI6ICdoYW5kbGVyJyxcbiAgICAgIGJ1bmRsaW5nOiBiYXNlQnVuZGxpbmcsXG4gICAgICB0aW1lb3V0OiBjZGsuRHVyYXRpb24uc2Vjb25kcygxMCksXG4gICAgICBtZW1vcnlTaXplOiAyNTYsXG4gICAgICBsb2dHcm91cDogd2VhdGhlckxvZ0dyb3VwLFxuICAgICAgZW52aXJvbm1lbnQ6IHtcbiAgICAgICAgTk9ERV9FTlY6IGlzUHJvZCA/ICdwcm9kdWN0aW9uJyA6ICdkZXZlbG9wbWVudCcsXG4gICAgICAgIEFXU19OT0RFSlNfQ09OTkVDVElPTl9SRVVTRV9FTkFCTEVEOiAnMScsXG4gICAgICAgIExPQ0FUSU9OX1JPVVRFX0NBTENVTEFUT1JfTkFNRTogdGhpcy5yb3V0ZUNhbGN1bGF0b3IuY2FsY3VsYXRvck5hbWUsXG4gICAgICB9LFxuICAgIH0pO1xuICAgIHRoaXMud2VhdGhlckZ1bmN0aW9uLmFkZFRvUm9sZVBvbGljeShcbiAgICAgIG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgYWN0aW9uczogWydnZW86Q2FsY3VsYXRlUm91dGUnXSxcbiAgICAgICAgcmVzb3VyY2VzOiBbdGhpcy5yb3V0ZUNhbGN1bGF0b3IuYXR0ckFybl0sXG4gICAgICB9KVxuICAgICk7XG5cbiAgICBjb25zdCB3ZWF0aGVySW50ZWdyYXRpb24gPSBuZXcgSHR0cExhbWJkYUludGVncmF0aW9uKFxuICAgICAgJ1dlYXRoZXJJbnRlZ3JhdGlvbicsXG4gICAgICB0aGlzLndlYXRoZXJGdW5jdGlvblxuICAgICk7XG5cbiAgICAvLyBEZWRpY2F0ZWQgbm9uLVZQQyBDb2duaXRvIEFkbWluIExhbWJkYSAocmVhY2hlcyBjb2duaXRvLWlkcCBvdmVyIEhUVFBTIHdpdGggMCBOQVQgR2F0ZXdheXMpXG4gICAgY29uc3QgY29nbml0b0FkbWluTG9nR3JvdXAgPSBuZXcgbG9ncy5Mb2dHcm91cCh0aGlzLCAnQ29nbml0b0FkbWluTG9nR3JvdXAnLCB7XG4gICAgICBsb2dHcm91cE5hbWU6IGAvYXdzL2xhbWJkYS9xdWV1ZW1pdHJhLSR7ZW52TmFtZX0tY29nbml0by1hZG1pbmAsXG4gICAgICByZXRlbnRpb246IGlzUHJvZCA/IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfTU9OVEggOiBsb2dzLlJldGVudGlvbkRheXMuT05FX1dFRUssXG4gICAgICByZW1vdmFsUG9saWN5OiBjZGsuUmVtb3ZhbFBvbGljeS5ERVNUUk9ZLFxuICAgIH0pO1xuXG4gICAgdGhpcy5jb2duaXRvQWRtaW5GdW5jdGlvbiA9IG5ldyBub2RlanMuTm9kZWpzRnVuY3Rpb24odGhpcywgJ0NvZ25pdG9BZG1pbkZ1bmN0aW9uJywge1xuICAgICAgZnVuY3Rpb25OYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LWNvZ25pdG8tYWRtaW5gLFxuICAgICAgcnVudGltZTogbGFtYmRhLlJ1bnRpbWUuTk9ERUpTXzIyX1gsXG4gICAgICBwcm9qZWN0Um9vdDogcmVwb1Jvb3QsXG4gICAgICBkZXBzTG9ja0ZpbGVQYXRoLFxuICAgICAgZW50cnk6IHBhdGguam9pbihiYWNrZW5kUm9vdCwgJ3NyYy9oYW5kbGVycy9jb2duaXRvQWRtaW4udHMnKSxcbiAgICAgIGhhbmRsZXI6ICdoYW5kbGVyJyxcbiAgICAgIGJ1bmRsaW5nOiBiYXNlQnVuZGxpbmcsXG4gICAgICB0aW1lb3V0OiBjZGsuRHVyYXRpb24uc2Vjb25kcygxMCksXG4gICAgICBtZW1vcnlTaXplOiAyNTYsXG4gICAgICBsb2dHcm91cDogY29nbml0b0FkbWluTG9nR3JvdXAsXG4gICAgICBlbnZpcm9ubWVudDoge1xuICAgICAgICBOT0RFX0VOVjogaXNQcm9kID8gJ3Byb2R1Y3Rpb24nIDogJ2RldmVsb3BtZW50JyxcbiAgICAgICAgQVdTX05PREVKU19DT05ORUNUSU9OX1JFVVNFX0VOQUJMRUQ6ICcxJyxcbiAgICAgICAgQ09HTklUT19VU0VSX1BPT0xfSUQ6IHRoaXMudXNlclBvb2wudXNlclBvb2xJZCxcbiAgICAgICAgQ09HTklUT19DTElFTlRfSUQ6IHRoaXMudXNlclBvb2xDbGllbnQudXNlclBvb2xDbGllbnRJZCxcbiAgICAgICAgSU5URVJOQUxfU1lOQ19TRUNSRVRfQVJOOiBpbnRlcm5hbFN5bmNTZWNyZXQuc2VjcmV0QXJuLFxuICAgICAgICBBQ0NPVU5UX0ZVTkNUSU9OX05BTUU6IHRoaXMuYWNjb3VudEZ1bmN0aW9uLmZ1bmN0aW9uTmFtZSxcbiAgICAgIH0sXG4gICAgfSk7XG4gICAgaW50ZXJuYWxTeW5jU2VjcmV0LmdyYW50UmVhZCh0aGlzLmNvZ25pdG9BZG1pbkZ1bmN0aW9uKTtcbiAgICB0aGlzLmFjY291bnRGdW5jdGlvbi5ncmFudEludm9rZSh0aGlzLmNvZ25pdG9BZG1pbkZ1bmN0aW9uKTtcblxuICAgIHRoaXMuY29nbml0b0FkbWluRnVuY3Rpb24uYWRkVG9Sb2xlUG9saWN5KFxuICAgICAgbmV3IGlhbS5Qb2xpY3lTdGF0ZW1lbnQoe1xuICAgICAgICBhY3Rpb25zOiBbXG4gICAgICAgICAgJ2NvZ25pdG8taWRwOkFkbWluQWRkVXNlclRvR3JvdXAnLFxuICAgICAgICAgICdjb2duaXRvLWlkcDpBZG1pblJlbW92ZVVzZXJGcm9tR3JvdXAnLFxuICAgICAgICBdLFxuICAgICAgICByZXNvdXJjZXM6IFt0aGlzLnVzZXJQb29sLnVzZXJQb29sQXJuXSxcbiAgICAgIH0pXG4gICAgKTtcblxuICAgIGNvbnN0IGNvZ25pdG9BZG1pbkludGVncmF0aW9uID0gbmV3IEh0dHBMYW1iZGFJbnRlZ3JhdGlvbihcbiAgICAgICdDb2duaXRvQWRtaW5JbnRlZ3JhdGlvbicsXG4gICAgICB0aGlzLmNvZ25pdG9BZG1pbkZ1bmN0aW9uXG4gICAgKTtcblxuICAgIC8vIFB1YmxpYyBBY2NvdW50IFJvdXRlcyAoaGFuZGxlZCBieSBub24tVlBDIENvZ25pdG9BZG1pbkZ1bmN0aW9uIHRvIHJlYWNoIENvZ25pdG8gd2l0aG91dCBOQVQvVlBDRSlcbiAgICBjb25zdCB0aHJvdHRsZWRSb3V0ZXM6IGFwaWd3djIuSHR0cFJvdXRlW10gPSBbXTtcbiAgICB0aHJvdHRsZWRSb3V0ZXMucHVzaChcbiAgICAgIC4uLnRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgICBwYXRoOiAnL2FwaS9hY2NvdW50L3JlZ2lzdGVyJyxcbiAgICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgICAgaW50ZWdyYXRpb246IGNvZ25pdG9BZG1pbkludGVncmF0aW9uLFxuICAgICAgfSlcbiAgICApO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWNjb3VudC9jb25maXJtJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogY29nbml0b0FkbWluSW50ZWdyYXRpb24sXG4gICAgfSk7XG4gICAgdGhyb3R0bGVkUm91dGVzLnB1c2goXG4gICAgICAuLi50aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgICAgcGF0aDogJy9hcGkvYWNjb3VudC9sb2dpbicsXG4gICAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICAgIGludGVncmF0aW9uOiBjb2duaXRvQWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIH0pXG4gICAgKTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL2FjY291bnQvcmVmcmVzaCcsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgaW50ZWdyYXRpb246IGNvZ25pdG9BZG1pbkludGVncmF0aW9uLFxuICAgIH0pO1xuICAgIHRocm90dGxlZFJvdXRlcy5wdXNoKFxuICAgICAgLi4udGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICAgIHBhdGg6ICcvYXBpL2FjY291bnQvZm9yZ290LXBhc3N3b3JkJyxcbiAgICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgICAgaW50ZWdyYXRpb246IGNvZ25pdG9BZG1pbkludGVncmF0aW9uLFxuICAgICAgfSlcbiAgICApO1xuICAgIHRocm90dGxlZFJvdXRlcy5wdXNoKFxuICAgICAgLi4udGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICAgIHBhdGg6ICcvYXBpL2FjY291bnQvcmVzZXQtcGFzc3dvcmQnLFxuICAgICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgICBpbnRlZ3JhdGlvbjogY29nbml0b0FkbWluSW50ZWdyYXRpb24sXG4gICAgICB9KVxuICAgICk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hY2NvdW50L2xvZ291dCcsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgaW50ZWdyYXRpb246IGNvZ25pdG9BZG1pbkludGVncmF0aW9uLFxuICAgIH0pO1xuXG4gICAgLy8gUHJvdGVjdGVkIEFjY291bnQgUm91dGVzIChDb2duaXRvIEpXVCBBdXRob3JpemVyKVxuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWNjb3VudC9tZScsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLkdFVCwgYXBpZ3d2Mi5IdHRwTWV0aG9kLlBBVENIXSxcbiAgICAgIGludGVncmF0aW9uOiBhY2NvdW50SW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuXG4gICAgLy8gUHJvdGVjdGVkIE5vdGlmaWNhdGlvbiBSb3V0ZXMgKGFsbCBhdXRoZW50aWNhdGVkIHJvbGVzIHZpYSBBY2NvdW50RnVuY3Rpb24pXG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9ub3RpZmljYXRpb25zJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VUXSxcbiAgICAgIGludGVncmF0aW9uOiBhY2NvdW50SW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvbm90aWZpY2F0aW9ucy91bnJlYWQtY291bnQnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGFjY291bnRJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9ub3RpZmljYXRpb25zL3JlYWQtYWxsJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUEFUQ0hdLFxuICAgICAgaW50ZWdyYXRpb246IGFjY291bnRJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9ub3RpZmljYXRpb25zL3tub3RpZmljYXRpb25JZH0vcmVhZCcsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBBVENIXSxcbiAgICAgIGludGVncmF0aW9uOiBhY2NvdW50SW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuXG4gICAgLy8gUHJvdGVjdGVkIE9mZmljZXIgRmFjaWxpdHkgUm91dGVzXG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9vZmZpY2VyL2ZhY2lsaXRpZXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVQsIGFwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9mYWNpbGl0aWVzL3tpZH0nLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IG9mZmljZXJJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9vZmZpY2VyL2ZhY2lsaXRpZXMve2ZhY2lsaXR5SWR9L3NlcnZpY2VzJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VULCBhcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogb2ZmaWNlckludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvc2VydmljZXMve3NlcnZpY2VJZH0nLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QQVRDSCwgYXBpZ3d2Mi5IdHRwTWV0aG9kLkRFTEVURV0sXG4gICAgICBpbnRlZ3JhdGlvbjogb2ZmaWNlckludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvZmFjaWxpdGllcy97ZmFjaWxpdHlJZH0vb3BlcmF0aW5nLWhvdXJzJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VULCBhcGlnd3YyLkh0dHBNZXRob2QuUFVUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuXG4gICAgLy8gUHJvdGVjdGVkIE9mZmljZXIgUXVldWUgTWFuYWdlbWVudCBSb3V0ZXNcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvc2VydmljZXMve3NlcnZpY2VJZH0vcXVldWUvb3BlbicsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgaW50ZWdyYXRpb246IG9mZmljZXJJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9vZmZpY2VyL3NlcnZpY2VzL3tzZXJ2aWNlSWR9L3F1ZXVlL3RvZGF5JyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L3BhdXNlJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogb2ZmaWNlckludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvcXVldWVzL3txdWV1ZUlkfS9yZXN1bWUnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L2Nsb3NlJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogb2ZmaWNlckludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvcXVldWVzL3txdWV1ZUlkfS9jYWxsLW5leHQnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L2RlbGF5JyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogb2ZmaWNlckludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvcXVldWVzL3txdWV1ZUlkfS93YWxrLWluJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogb2ZmaWNlckludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL29mZmljZXIvcXVldWVzL3txdWV1ZUlkfS90b2tlbnMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IG9mZmljZXJJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9vZmZpY2VyL3F1ZXVlcy97cXVldWVJZH0vdG9rZW5zL3t0b2tlbklkfS9hcnJpdmUnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L3Rva2Vucy97dG9rZW5JZH0vc3RhcnQnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L3Rva2Vucy97dG9rZW5JZH0vY29tcGxldGUnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L3Rva2Vucy97dG9rZW5JZH0vbm8tc2hvdycsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgaW50ZWdyYXRpb246IG9mZmljZXJJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9vZmZpY2VyL3F1ZXVlcy97cXVldWVJZH0vZXRhJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VUXSxcbiAgICAgIGludGVncmF0aW9uOiBvZmZpY2VySW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvb2ZmaWNlci9xdWV1ZXMve3F1ZXVlSWR9L2Fycml2YWwtb3ZlcnZpZXcnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IG9mZmljZXJJbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG5cbiAgICAvLyBQdWJsaWMgRmFjaWxpdHkgRGlzY292ZXJ5IFJvdXRlcyAodW5hdXRoZW50aWNhdGVkKVxuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvcHVibGljL2NhdGVnb3JpZXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IHB1YmxpY0ludGVncmF0aW9uLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvcHVibGljL2ZhY2lsaXRpZXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IHB1YmxpY0ludGVncmF0aW9uLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvcHVibGljL2ZhY2lsaXRpZXMvYWx0ZXJuYXRpdmVzJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VUXSxcbiAgICAgIGludGVncmF0aW9uOiBwdWJsaWNJbnRlZ3JhdGlvbixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL3B1YmxpYy9mYWNpbGl0aWVzL3tmYWNpbGl0eUlkfScsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLkdFVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogcHVibGljSW50ZWdyYXRpb24sXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9wdWJsaWMvZmFjaWxpdGllcy97ZmFjaWxpdHlJZH0vc2VydmljZXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IHB1YmxpY0ludGVncmF0aW9uLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvcHVibGljL2ZhY2lsaXRpZXMve2ZhY2lsaXR5SWR9L29wZXJhdGluZy1ob3VycycsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLkdFVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogcHVibGljSW50ZWdyYXRpb24sXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9wdWJsaWMvc2VydmljZXMve3NlcnZpY2VJZH0vcXVldWUvdG9kYXknLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IHB1YmxpY0ludGVncmF0aW9uLFxuICAgIH0pO1xuICAgIHRocm90dGxlZFJvdXRlcy5wdXNoKFxuICAgICAgLi4udGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICAgIHBhdGg6ICcvYXBpL3B1YmxpYy93ZWF0aGVyJyxcbiAgICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgICBpbnRlZ3JhdGlvbjogd2VhdGhlckludGVncmF0aW9uLFxuICAgICAgfSlcbiAgICApO1xuICAgIHRocm90dGxlZFJvdXRlcy5wdXNoKFxuICAgICAgLi4udGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICAgIHBhdGg6ICcvYXBpL3B1YmxpYy93ZWF0aGVyL2Fycml2YWwnLFxuICAgICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgICBpbnRlZ3JhdGlvbjogd2VhdGhlckludGVncmF0aW9uLFxuICAgICAgfSlcbiAgICApO1xuXG4gICAgLy8gUHJvdGVjdGVkIENpdGl6ZW4gVG9rZW4gQm9va2luZyBSb3V0ZXNcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL2NpdGl6ZW4vcXVldWVzL3txdWV1ZUlkfS90b2tlbnMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBjaXRpemVuSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvY2l0aXplbi90b2tlbnMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGNpdGl6ZW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9jaXRpemVuL3Rva2Vucy97dG9rZW5JZH0nLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGNpdGl6ZW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9jaXRpemVuL3Rva2Vucy97dG9rZW5JZH0vY2FuY2VsJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogY2l0aXplbkludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL2NpdGl6ZW4vdG9rZW5zL3t0b2tlbklkfS9ldGEnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGNpdGl6ZW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9jaXRpemVuL3Rva2Vucy97dG9rZW5JZH0vYXJyaXZhbC1yZWNvbW1lbmRhdGlvbicsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLkdFVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogY2l0aXplbkludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL2NpdGl6ZW4vdG9rZW5zL3t0b2tlbklkfS9yZWpvaW4nLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBjaXRpemVuSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuXG4gICAgLy8gUHJvdGVjdGVkIEFkbWluIENhdGVnb3J5IE1hbmFnZW1lbnQgUm91dGVzXG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9jYXRlZ29yaWVzJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VULCBhcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogYWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9jYXRlZ29yaWVzL3tjb2RlfScsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBBVENILCBhcGlnd3YyLkh0dHBNZXRob2QuREVMRVRFXSxcbiAgICAgIGludGVncmF0aW9uOiBhZG1pbkludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcblxuICAgIC8vIFByb3RlY3RlZCBBZG1pbiBGYWNpbGl0eSBBcHByb3ZhbCBSb3V0ZXNcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL2FkbWluL2ZhY2lsaXRpZXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGFkbWluSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWRtaW4vZmFjaWxpdGllcy97aWR9JyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuR0VUXSxcbiAgICAgIGludGVncmF0aW9uOiBhZG1pbkludGVncmF0aW9uLFxuICAgICAgYXV0aG9yaXplcjogand0QXV0aG9yaXplcixcbiAgICB9KTtcbiAgICB0aGlzLmh0dHBBcGkuYWRkUm91dGVzKHtcbiAgICAgIHBhdGg6ICcvYXBpL2FkbWluL2ZhY2lsaXRpZXMve2lkfS9hcHByb3ZlJyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogYWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9mYWNpbGl0aWVzL3tpZH0vcmVqZWN0JyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogYWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9kYXNoYm9hcmQnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGFkbWluSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWRtaW4vb2ZmaWNlcnMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGFkbWluSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWRtaW4vb2ZmaWNlcnMve29mZmljZXJJZH0vYXBwcm92ZScsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLlBPU1RdLFxuICAgICAgaW50ZWdyYXRpb246IGFkbWluSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWRtaW4vb2ZmaWNlcnMve29mZmljZXJJZH0vcmVqZWN0JyxcbiAgICAgIG1ldGhvZHM6IFthcGlnd3YyLkh0dHBNZXRob2QuUE9TVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogYWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9vZmZpY2Vycy97b2ZmaWNlcklkfS9zdGF0dXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QQVRDSF0sXG4gICAgICBpbnRlZ3JhdGlvbjogYWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9xdWV1ZXMnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5HRVRdLFxuICAgICAgaW50ZWdyYXRpb246IGFkbWluSW50ZWdyYXRpb24sXG4gICAgICBhdXRob3JpemVyOiBqd3RBdXRob3JpemVyLFxuICAgIH0pO1xuICAgIHRoaXMuaHR0cEFwaS5hZGRSb3V0ZXMoe1xuICAgICAgcGF0aDogJy9hcGkvYWRtaW4vYXVkaXQtbG9ncycsXG4gICAgICBtZXRob2RzOiBbYXBpZ3d2Mi5IdHRwTWV0aG9kLkdFVF0sXG4gICAgICBpbnRlZ3JhdGlvbjogYWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG4gICAgdGhpcy5odHRwQXBpLmFkZFJvdXRlcyh7XG4gICAgICBwYXRoOiAnL2FwaS9hZG1pbi9jb2duaXRvL29mZmljZXJzL3N5bmMtZ3JvdXAnLFxuICAgICAgbWV0aG9kczogW2FwaWd3djIuSHR0cE1ldGhvZC5QT1NUXSxcbiAgICAgIGludGVncmF0aW9uOiBjb2duaXRvQWRtaW5JbnRlZ3JhdGlvbixcbiAgICAgIGF1dGhvcml6ZXI6IGp3dEF1dGhvcml6ZXIsXG4gICAgfSk7XG5cbiAgICAvLyBBUEkgR2F0ZXdheSBhY2Nlc3MgbG9nZ2luZyBvbiBkZWZhdWx0IHN0YWdlXG4gICAgY29uc3QgYXBpTG9nR3JvdXAgPSBuZXcgbG9ncy5Mb2dHcm91cCh0aGlzLCAnSHR0cEFwaUFjY2Vzc0xvZ0dyb3VwJywge1xuICAgICAgbG9nR3JvdXBOYW1lOiBgL2F3cy9hcGlnYXRld2F5L3F1ZXVlbWl0cmEtJHtlbnZOYW1lfS1odHRwLWFwaWAsXG4gICAgICByZXRlbnRpb246IGlzUHJvZCA/IGxvZ3MuUmV0ZW50aW9uRGF5cy5PTkVfTU9OVEggOiBsb2dzLlJldGVudGlvbkRheXMuT05FX1dFRUssXG4gICAgICByZW1vdmFsUG9saWN5OiBjZGsuUmVtb3ZhbFBvbGljeS5ERVNUUk9ZLFxuICAgIH0pO1xuXG4gICAgY29uc3QgZGVmYXVsdFN0YWdlID0gdGhpcy5odHRwQXBpLmRlZmF1bHRTdGFnZT8ubm9kZS5kZWZhdWx0Q2hpbGQgYXMgYXBpZ3d2Mi5DZm5TdGFnZSB8IHVuZGVmaW5lZDtcbiAgICBpZiAoZGVmYXVsdFN0YWdlKSB7XG4gICAgICBmb3IgKGNvbnN0IHJvdXRlIG9mIHRocm90dGxlZFJvdXRlcykge1xuICAgICAgICBjb25zdCBjZm5Sb3V0ZSA9IHJvdXRlLm5vZGUuZGVmYXVsdENoaWxkIGFzIGFwaWd3djIuQ2ZuUm91dGUgfCB1bmRlZmluZWQ7XG4gICAgICAgIGlmIChjZm5Sb3V0ZSkge1xuICAgICAgICAgIGRlZmF1bHRTdGFnZS5hZGREZXBlbmRlbmN5KGNmblJvdXRlKTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgICAgZGVmYXVsdFN0YWdlLmRlZmF1bHRSb3V0ZVNldHRpbmdzID0ge1xuICAgICAgICB0aHJvdHRsaW5nQnVyc3RMaW1pdDogMTAwLFxuICAgICAgICB0aHJvdHRsaW5nUmF0ZUxpbWl0OiA1MCxcbiAgICAgIH07XG4gICAgICBkZWZhdWx0U3RhZ2Uucm91dGVTZXR0aW5ncyA9IHtcbiAgICAgICAgJ0dFVCAvYXBpL3B1YmxpYy93ZWF0aGVyJzogeyBUaHJvdHRsaW5nQnVyc3RMaW1pdDogMzAsIFRocm90dGxpbmdSYXRlTGltaXQ6IDE1IH0sXG4gICAgICAgICdQT1NUIC9hcGkvcHVibGljL3dlYXRoZXIvYXJyaXZhbCc6IHsgVGhyb3R0bGluZ0J1cnN0TGltaXQ6IDMwLCBUaHJvdHRsaW5nUmF0ZUxpbWl0OiAxNSB9LFxuICAgICAgICAnUE9TVCAvYXBpL2FjY291bnQvbG9naW4nOiB7IFRocm90dGxpbmdCdXJzdExpbWl0OiAyMCwgVGhyb3R0bGluZ1JhdGVMaW1pdDogMTAgfSxcbiAgICAgICAgJ1BPU1QgL2FwaS9hY2NvdW50L3JlZ2lzdGVyJzogeyBUaHJvdHRsaW5nQnVyc3RMaW1pdDogMTAsIFRocm90dGxpbmdSYXRlTGltaXQ6IDUgfSxcbiAgICAgICAgJ1BPU1QgL2FwaS9hY2NvdW50L2ZvcmdvdC1wYXNzd29yZCc6IHsgVGhyb3R0bGluZ0J1cnN0TGltaXQ6IDEwLCBUaHJvdHRsaW5nUmF0ZUxpbWl0OiA1IH0sXG4gICAgICAgICdQT1NUIC9hcGkvYWNjb3VudC9yZXNldC1wYXNzd29yZCc6IHsgVGhyb3R0bGluZ0J1cnN0TGltaXQ6IDEwLCBUaHJvdHRsaW5nUmF0ZUxpbWl0OiA1IH0sXG4gICAgICB9O1xuICAgICAgZGVmYXVsdFN0YWdlLmFjY2Vzc0xvZ1NldHRpbmdzID0ge1xuICAgICAgICBkZXN0aW5hdGlvbkFybjogYXBpTG9nR3JvdXAubG9nR3JvdXBBcm4sXG4gICAgICAgIGZvcm1hdDogSlNPTi5zdHJpbmdpZnkoe1xuICAgICAgICAgIHJlcXVlc3RJZDogJyRjb250ZXh0LnJlcXVlc3RJZCcsXG4gICAgICAgICAgaXA6ICckY29udGV4dC5pZGVudGl0eS5zb3VyY2VJcCcsXG4gICAgICAgICAgcmVxdWVzdFRpbWU6ICckY29udGV4dC5yZXF1ZXN0VGltZScsXG4gICAgICAgICAgaHR0cE1ldGhvZDogJyRjb250ZXh0Lmh0dHBNZXRob2QnLFxuICAgICAgICAgIHJvdXRlS2V5OiAnJGNvbnRleHQucm91dGVLZXknLFxuICAgICAgICAgIHN0YXR1czogJyRjb250ZXh0LnN0YXR1cycsXG4gICAgICAgICAgcmVzcG9uc2VMZW5ndGg6ICckY29udGV4dC5yZXNwb25zZUxlbmd0aCcsXG4gICAgICAgICAgaW50ZWdyYXRpb25FcnJvcjogJyRjb250ZXh0LmludGVncmF0aW9uRXJyb3JNZXNzYWdlJyxcbiAgICAgICAgfSksXG4gICAgICB9O1xuICAgIH1cblxuICAgIC8vIDcuIEV2ZW50QnJpZGdlLCBTdGVwIEZ1bmN0aW9ucyAmIFNOUyBGb3VuZGF0aW9uc1xuICAgIHRoaXMuZXZlbnRCdXMgPSBuZXcgZXZlbnRzLkV2ZW50QnVzKHRoaXMsICdRdWV1ZU1pdHJhRXZlbnRCdXMnLCB7XG4gICAgICBldmVudEJ1c05hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tZXZlbnRzYCxcbiAgICB9KTtcblxuICAgIG5ldyBldmVudHMuUnVsZSh0aGlzLCAnUXVldWVNaXRyYVNjaGVkdWxlZEpvYnNSdWxlJywge1xuICAgICAgcnVsZU5hbWU6IGBxdWV1ZW1pdHJhLSR7ZW52TmFtZX0tc2NoZWR1bGVkLWpvYnNgLFxuICAgICAgc2NoZWR1bGU6IGV2ZW50cy5TY2hlZHVsZS5yYXRlKGNkay5EdXJhdGlvbi5taW51dGVzKDUpKSxcbiAgICAgIHRhcmdldHM6IFtuZXcgdGFyZ2V0cy5MYW1iZGFGdW5jdGlvbih0aGlzLmpvYnNGdW5jdGlvbildLFxuICAgIH0pO1xuXG4gICAgY29uc3Qgd2FpdEdyYWNlUGVyaW9kID0gbmV3IHNmbi5XYWl0KHRoaXMsICdXYWl0R3JhY2VQZXJpb2QnLCB7XG4gICAgICB0aW1lOiBzZm4uV2FpdFRpbWUuc2Vjb25kc1BhdGgoJyQud2FpdFNlY29uZHMnKSxcbiAgICB9KTtcbiAgICBjb25zdCBpbnZva2VOb1Nob3dUYXNrID0gbmV3IHRhc2tzLkxhbWJkYUludm9rZSh0aGlzLCAnSW52b2tlTm9TaG93R3JhY2VIYW5kbGVyJywge1xuICAgICAgbGFtYmRhRnVuY3Rpb246IHRoaXMubm9TaG93RnVuY3Rpb24sXG4gICAgICBwYXlsb2FkUmVzcG9uc2VPbmx5OiB0cnVlLFxuICAgIH0pO1xuICAgIHRoaXMubm9TaG93R3JhY2VTdGF0ZU1hY2hpbmUgPSBuZXcgc2ZuLlN0YXRlTWFjaGluZSh0aGlzLCAnTm9TaG93R3JhY2VTdGF0ZU1hY2hpbmUnLCB7XG4gICAgICBzdGF0ZU1hY2hpbmVOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LW5vc2hvdy1ncmFjZWAsXG4gICAgICBkZWZpbml0aW9uQm9keTogc2ZuLkRlZmluaXRpb25Cb2R5LmZyb21DaGFpbmFibGUod2FpdEdyYWNlUGVyaW9kLm5leHQoaW52b2tlTm9TaG93VGFzaykpLFxuICAgICAgdGltZW91dDogY2RrLkR1cmF0aW9uLmhvdXJzKDIpLFxuICAgIH0pO1xuXG4gICAgdGhpcy5ub3RpZmljYXRpb25zVG9waWMgPSBuZXcgc25zLlRvcGljKHRoaXMsICdRdWV1ZU1pdHJhTm90aWZpY2F0aW9uc1RvcGljJywge1xuICAgICAgdG9waWNOYW1lOiBgcXVldWVtaXRyYS0ke2Vudk5hbWV9LW5vdGlmaWNhdGlvbnNgLFxuICAgICAgZGlzcGxheU5hbWU6ICdRdWV1ZU1pdHJhIE5vdGlmaWNhdGlvbnMnLFxuICAgIH0pO1xuXG4gICAgZm9yIChjb25zdCBmbiBvZiBbXG4gICAgICB0aGlzLm9mZmljZXJGdW5jdGlvbixcbiAgICAgIHRoaXMuY2l0aXplbkZ1bmN0aW9uLFxuICAgICAgdGhpcy5ub1Nob3dGdW5jdGlvbixcbiAgICAgIHRoaXMuam9ic0Z1bmN0aW9uLFxuICAgIF0pIHtcbiAgICAgIHRoaXMubm90aWZpY2F0aW9uc1RvcGljLmdyYW50UHVibGlzaChmbik7XG4gICAgICAvLyBEaXJlY3QtdG8tUGhvbmVOdW1iZXIgU05TIFNNUyBwdWJsaXNoaW5nIHJlcXVpcmVzICcqJyByZXNvdXJjZSwgcmVzdHJpY3RlZCB0byBzdGFjayByZWdpb25cbiAgICAgIGZuLmFkZFRvUm9sZVBvbGljeShcbiAgICAgICAgbmV3IGlhbS5Qb2xpY3lTdGF0ZW1lbnQoe1xuICAgICAgICAgIGFjdGlvbnM6IFsnc25zOlB1Ymxpc2gnXSxcbiAgICAgICAgICByZXNvdXJjZXM6IFsnKiddLFxuICAgICAgICAgIGNvbmRpdGlvbnM6IHtcbiAgICAgICAgICAgIFN0cmluZ0VxdWFsczoge1xuICAgICAgICAgICAgICAnYXdzOlJlcXVlc3RlZFJlZ2lvbic6IHRoaXMucmVnaW9uLFxuICAgICAgICAgICAgfSxcbiAgICAgICAgICB9LFxuICAgICAgICB9KVxuICAgICAgKTtcbiAgICAgIGZuLmFkZEVudmlyb25tZW50KCdTTlNfVE9QSUNfQVJOJywgdGhpcy5ub3RpZmljYXRpb25zVG9waWMudG9waWNBcm4pO1xuICAgICAgZm4uYWRkRW52aXJvbm1lbnQoJ1NOU19TTVNfRU5BQkxFRCcsICdmYWxzZScpO1xuICAgIH1cblxuICAgIC8vIDguIEFXUyBBbXBsaWZ5IEhvc3RpbmcgKEZyb250ZW5kIFNQQSDigJQgbm8gR2l0IHJlcG8gdG9rZW4gb3Igc2VjcmV0cyBhdHRhY2hlZClcbiAgICB0aGlzLmFtcGxpZnlBcHAgPSBuZXcgYW1wbGlmeS5DZm5BcHAodGhpcywgJ1F1ZXVlTWl0cmFBbXBsaWZ5QXBwJywge1xuICAgICAgbmFtZTogYHF1ZXVlbWl0cmEtJHtlbnZOYW1lfS13ZWJgLFxuICAgICAgcGxhdGZvcm06ICdXRUInLFxuICAgICAgZW52aXJvbm1lbnRWYXJpYWJsZXM6IFtcbiAgICAgICAgeyBuYW1lOiAnVklURV9BUElfQkFTRV9VUkwnLCB2YWx1ZTogdGhpcy5odHRwQXBpLmFwaUVuZHBvaW50IH0sXG4gICAgICAgIHsgbmFtZTogJ1ZJVEVfQVdTX1JFR0lPTicsIHZhbHVlOiB0aGlzLnJlZ2lvbiB9LFxuICAgICAgICB7IG5hbWU6ICdWSVRFX0NPR05JVE9fVVNFUl9QT09MX0lEJywgdmFsdWU6IHRoaXMudXNlclBvb2wudXNlclBvb2xJZCB9LFxuICAgICAgICB7IG5hbWU6ICdWSVRFX0NPR05JVE9fQ0xJRU5UX0lEJywgdmFsdWU6IHRoaXMudXNlclBvb2xDbGllbnQudXNlclBvb2xDbGllbnRJZCB9LFxuICAgICAgICB7IG5hbWU6ICdWSVRFX0dPT0dMRV9JRFBfRU5BQkxFRCcsIHZhbHVlOiAnZmFsc2UnIH0sXG4gICAgICBdLFxuICAgICAgY3VzdG9tUnVsZXM6IFtcbiAgICAgICAge1xuICAgICAgICAgIHNvdXJjZTogJzwvXlteLl0rJHxcXFxcLig/IShjc3N8Z2lmfGljb3xqcGd8anN8cG5nfHR4dHxzdmd8d29mZnx3b2ZmMnx0dGZ8bWFwfGpzb24pJCkoW14uXSskKS8+JyxcbiAgICAgICAgICB0YXJnZXQ6ICcvaW5kZXguaHRtbCcsXG4gICAgICAgICAgc3RhdHVzOiAnMjAwJyxcbiAgICAgICAgfSxcbiAgICAgIF0sXG4gICAgICBidWlsZFNwZWM6IFtcbiAgICAgICAgJ3ZlcnNpb246IDEnLFxuICAgICAgICAnZnJvbnRlbmQ6JyxcbiAgICAgICAgJyAgcGhhc2VzOicsXG4gICAgICAgICcgICAgcHJlQnVpbGQ6JyxcbiAgICAgICAgJyAgICAgIGNvbW1hbmRzOicsXG4gICAgICAgICcgICAgICAgIC0gbnBtIGNpJyxcbiAgICAgICAgJyAgICBidWlsZDonLFxuICAgICAgICAnICAgICAgY29tbWFuZHM6JyxcbiAgICAgICAgJyAgICAgICAgLSBucG0gLS1wcmVmaXggZnJvbnRlbmQgcnVuIGJ1aWxkJyxcbiAgICAgICAgJyAgYXJ0aWZhY3RzOicsXG4gICAgICAgICcgICAgYmFzZURpcmVjdG9yeTogZnJvbnRlbmQvZGlzdCcsXG4gICAgICAgICcgICAgZmlsZXM6JyxcbiAgICAgICAgXCIgICAgICAtICcqKi8qJ1wiLFxuICAgICAgXS5qb2luKCdcXG4nKSxcbiAgICB9KTtcblxuICAgIC8vIDkuIFNhZmUgU3RhY2sgT3V0cHV0cyAoTm8gc2VjcmV0cyBvciBwYXNzd29yZHMgZXhwb3NlZClcbiAgICBuZXcgY2RrLkNmbk91dHB1dCh0aGlzLCAnQXBpQmFzZVVybCcsIHtcbiAgICAgIHZhbHVlOiB0aGlzLmh0dHBBcGkuYXBpRW5kcG9pbnQsXG4gICAgICBkZXNjcmlwdGlvbjogJ0FQSSBHYXRld2F5IEhUVFAgQVBJIGJhc2UgVVJMJyxcbiAgICB9KTtcblxuICAgIG5ldyBjZGsuQ2ZuT3V0cHV0KHRoaXMsICdDb2duaXRvVXNlclBvb2xJZCcsIHtcbiAgICAgIHZhbHVlOiB0aGlzLnVzZXJQb29sLnVzZXJQb29sSWQsXG4gICAgICBkZXNjcmlwdGlvbjogJ0NvZ25pdG8gVXNlciBQb29sIElEJyxcbiAgICB9KTtcblxuICAgIG5ldyBjZGsuQ2ZuT3V0cHV0KHRoaXMsICdDb2duaXRvVXNlclBvb2xDbGllbnRJZCcsIHtcbiAgICAgIHZhbHVlOiB0aGlzLnVzZXJQb29sQ2xpZW50LnVzZXJQb29sQ2xpZW50SWQsXG4gICAgICBkZXNjcmlwdGlvbjogJ0NvZ25pdG8gVXNlciBQb29sIFdlYiBDbGllbnQgSUQnLFxuICAgIH0pO1xuXG4gICAgbmV3IGNkay5DZm5PdXRwdXQodGhpcywgJ1Jkc0VuZHBvaW50QWRkcmVzcycsIHtcbiAgICAgIHZhbHVlOiB0aGlzLmRhdGFiYXNlLmRiSW5zdGFuY2VFbmRwb2ludEFkZHJlc3MsXG4gICAgICBkZXNjcmlwdGlvbjogJ1ByaXZhdGUgUkRTIFBvc3RncmVTUUwgZW5kcG9pbnQgYWRkcmVzcycsXG4gICAgfSk7XG5cbiAgICBpZiAodGhpcy5kYXRhYmFzZS5zZWNyZXQpIHtcbiAgICAgIG5ldyBjZGsuQ2ZuT3V0cHV0KHRoaXMsICdEYXRhYmFzZVNlY3JldEFybicsIHtcbiAgICAgICAgdmFsdWU6IHRoaXMuZGF0YWJhc2Uuc2VjcmV0LnNlY3JldEFybixcbiAgICAgICAgZGVzY3JpcHRpb246ICdTZWNyZXRzIE1hbmFnZXIgQVJOIGZvciBSRFMgUG9zdGdyZVNRTCBjcmVkZW50aWFscyAoQVJOIG9ubHkpJyxcbiAgICAgIH0pO1xuICAgIH1cblxuICAgIG5ldyBjZGsuQ2ZuT3V0cHV0KHRoaXMsICdTbnNUb3BpY0FybicsIHtcbiAgICAgIHZhbHVlOiB0aGlzLm5vdGlmaWNhdGlvbnNUb3BpYy50b3BpY0FybixcbiAgICAgIGRlc2NyaXB0aW9uOiAnU05TIFRvcGljIEFSTiBmb3Igb3B0aW9uYWwgbm90aWZpY2F0aW9ucycsXG4gICAgfSk7XG5cbiAgICBuZXcgY2RrLkNmbk91dHB1dCh0aGlzLCAnQW1wbGlmeUFwcElkJywge1xuICAgICAgdmFsdWU6IHRoaXMuYW1wbGlmeUFwcC5hdHRyQXBwSWQsXG4gICAgICBkZXNjcmlwdGlvbjogJ0FXUyBBbXBsaWZ5IEhvc3RpbmcgQXBwIElEJyxcbiAgICB9KTtcblxuICAgIG5ldyBjZGsuQ2ZuT3V0cHV0KHRoaXMsICdBbXBsaWZ5RGVmYXVsdERvbWFpbicsIHtcbiAgICAgIHZhbHVlOiBgaHR0cHM6Ly9tYWluLiR7dGhpcy5hbXBsaWZ5QXBwLmF0dHJEZWZhdWx0RG9tYWlufWAsXG4gICAgICBkZXNjcmlwdGlvbjogJ0RlZmF1bHQgSFRUUFMgZG9tYWluIG9uY2UgYSBicmFuY2ggaXMgY29ubmVjdGVkL2RlcGxveWVkIGluIEFtcGxpZnknLFxuICAgIH0pO1xuXG4gICAgbmV3IGNkay5DZm5PdXRwdXQodGhpcywgJ1RlbXBNaWdyYXRpb25GdW5jdGlvbk5hbWUnLCB7XG4gICAgICB2YWx1ZTogdGVtcE1pZ3JhdGlvbkZ1bmN0aW9uLmZ1bmN0aW9uTmFtZSxcbiAgICAgIGRlc2NyaXB0aW9uOiAnVEVNUE9SQVJZIG9uZS10aW1lIGRhdGFiYXNlIG1pZ3JhdGlvbiBMYW1iZGEgbmFtZSAocmVtb3ZlIGFmdGVyIG1pZ3JhdGlvbnMgY29tcGxldGUpJyxcbiAgICB9KTtcblxuICAgIG5ldyBjZGsuQ2ZuT3V0cHV0KHRoaXMsICdUZW1wQWRtaW5Cb290c3RyYXBGdW5jdGlvbk5hbWUnLCB7XG4gICAgICB2YWx1ZTogdGVtcEFkbWluQm9vdHN0cmFwRnVuY3Rpb24uZnVuY3Rpb25OYW1lLFxuICAgICAgZGVzY3JpcHRpb246ICdURU1QT1JBUlkgb25lLXRpbWUgYWRtaW4gYm9vdHN0cmFwIExhbWJkYSBuYW1lIChyZW1vdmUgYWZ0ZXIgaW5pdGlhbCBhZG1pbiBib290c3RyYXApJyxcbiAgICB9KTtcbiAgfVxufVxuIl19