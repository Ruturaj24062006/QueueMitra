import * as cdk from 'aws-cdk-lib';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as events from 'aws-cdk-lib/aws-events';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as location from 'aws-cdk-lib/aws-location';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';
export interface QueueMitraStackProps extends cdk.StackProps {
    environmentName?: 'dev' | 'prod';
    allowedOrigins?: string[];
}
export declare class QueueMitraStack extends cdk.Stack {
    readonly vpc: ec2.Vpc;
    readonly lambdaSecurityGroup: ec2.SecurityGroup;
    readonly rdsSecurityGroup: ec2.SecurityGroup;
    readonly secretsManagerEndpointSecurityGroup: ec2.SecurityGroup;
    readonly secretsManagerVpcEndpoint: ec2.InterfaceVpcEndpoint;
    readonly cognitoIdpEndpointSecurityGroup?: ec2.SecurityGroup;
    readonly cognitoIdpVpcEndpoint?: ec2.InterfaceVpcEndpoint;
    readonly databaseLambdaVpcConfig: {
        vpc: ec2.IVpc;
        vpcSubnets: ec2.SubnetSelection;
        securityGroups: ec2.ISecurityGroup[];
    };
    readonly database: rds.DatabaseInstance;
    readonly userPool: cognito.UserPool;
    readonly userPoolClient: cognito.UserPoolClient;
    readonly httpApi: apigwv2.HttpApi;
    readonly healthCheckFunction: lambda.Function;
    readonly accountFunction: lambda.Function;
    readonly officerFunction: lambda.Function;
    readonly adminFunction: lambda.Function;
    readonly publicFunction: lambda.Function;
    readonly citizenFunction: lambda.Function;
    readonly weatherFunction: lambda.Function;
    readonly cognitoAdminFunction: lambda.Function;
    readonly noShowFunction: lambda.Function;
    readonly jobsFunction: lambda.Function;
    readonly noShowGraceStateMachine: sfn.StateMachine;
    readonly eventBus: events.EventBus;
    readonly notificationsTopic: sns.Topic;
    readonly routeCalculator: location.CfnRouteCalculator;
    readonly amplifyApp: amplify.CfnApp;
    constructor(scope: Construct, id: string, props?: QueueMitraStackProps);
}
