import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts"
import type { AwsCredentialIdentity, AwsCredentialIdentityProvider } from "@aws-sdk/types"
import type { SiteConfig } from "@/types/config"

export const DEFAULT_ASSUME_ROLE_SECONDS = 3600

export async function getStsToken(
  credentials: AwsCredentialIdentity | AwsCredentialIdentityProvider,
  roleArn: string,
  customConfig: SiteConfig,
) {
  const stsClient = new STSClient({
    endpoint: customConfig.stsEndpoint ?? customConfig.s3.endpoint,
    region: customConfig.s3.region || "us-east-1",
    credentials,
  })

  const durationSeconds = customConfig.session?.durationSeconds ?? DEFAULT_ASSUME_ROLE_SECONDS
  const command = new AssumeRoleCommand({
    RoleArn: roleArn,
    RoleSessionName: "console",
    DurationSeconds: durationSeconds,
  })

  const response = await stsClient.send(command)
  if (!response.Credentials) {
    throw new Error("Failed to retrieve credentials")
  }
  return response.Credentials
}
