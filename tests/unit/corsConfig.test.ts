import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('API Gateway Dev CORS Configuration', () => {
  it('allows both localhost:5173 and https://queuemitra.amplify.app in synthesized dev template', () => {
    const templatePath = path.resolve(
      process.cwd(),
      'infrastructure/cdk.out/QueueMitraStack.template.json'
    );
    const raw = fs.readFileSync(templatePath, 'utf8');
    const template = JSON.parse(raw) as {
      Resources: Record<
        string,
        {
          Type: string;
          Properties?: {
            CorsConfiguration?: {
              AllowOrigins?: string[];
              AllowMethods?: string[];
              AllowHeaders?: string[];
            };
          };
        }
      >;
    };

    const httpApi = Object.values(template.Resources).find(
      (r) => r.Type === 'AWS::ApiGatewayV2::Api'
    );
    expect(httpApi).toBeDefined();

    const cors = httpApi?.Properties?.CorsConfiguration;
    expect(cors?.AllowOrigins).toEqual([
      'http://localhost:5173',
      'https://queuemitra.amplify.app',
    ]);
    expect(cors?.AllowMethods).toEqual([
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ]);
    expect(cors?.AllowHeaders).toEqual(['Content-Type', 'Authorization']);
  });
});
