# QueueMitra AWS Deployment Guide (`ap-south-1`)

## 1. Prerequisites

1. **AWS Account & IAM Permissions**: Configure AWS CLI (`aws configure`) with credentials permitted to deploy CloudFormation, VPC, RDS, Secrets Manager, Cognito, Lambda, API Gateway, EventBridge, SNS, and CloudWatch in `ap-south-1`.
2. **AWS CDK Bootstrap** (one-time per account/region):
   ```bash
   npx cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1
   ```
3. **Build Backend Before Synth/Deploy**:
   ```bash
   npm run build:backend
   ```

## 2. Synthesize & Deploy Commands

```bash
# Synthesize CloudFormation template (dev by default)
npm run cdk:synth

# Preview changes before deploying
npm run cdk:diff

# Deploy dev stack
npm run cdk:deploy

# Synthesize production configuration
npm --prefix infrastructure run synth -- -c env=prod
```

## 3. Cost Considerations & Cleanup

- **Amazon RDS (`db.t4g.micro`)** incurs hourly charges while running, even when idle (~$12–15/month if left running continuously).
- **NAT Gateways** are intentionally omitted (`natGateways: 0`) to avoid ~$32/month in idle charges.
- **Enhanced RDS Monitoring** is disabled (`monitoringInterval: 0`) to avoid extra monitoring fees.
- **Cleanup**: When finished with hackathon testing, destroy the dev stack to stop RDS charges:
  ```bash
  npm --prefix infrastructure run cdk -- destroy
  ```
