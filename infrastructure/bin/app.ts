#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { QueueMitraStack } from '../lib/queuemitra-stack';

const app = new cdk.App();

const envContext = app.node.tryGetContext('env');
const environmentName = envContext === 'prod' ? 'prod' : 'dev';

new QueueMitraStack(app, 'QueueMitraStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: 'ap-southeast-2',
  },
  environmentName,
  description: 'QueueMitra — Winter-Aware Public Service Queue Management Platform',
});
