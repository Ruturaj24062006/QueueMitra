#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { QueueMitraStack } from '../lib/queuemitra-stack';

const app = new cdk.App();

new QueueMitraStack(app, 'QueueMitraStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: 'ap-south-1',
  },
  description: 'QueueMitra — Winter-Aware Public Service Queue Management Platform',
});
