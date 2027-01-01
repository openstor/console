import { createServiceAccount, type ServiceAccountAdmin, type ServiceAccountCredentials } from "./service-account-api"

export function buildListUserServiceAccountsRequest(userName: string) {
  return {
    url: "/list-service-accounts",
    params: { user: userName },
  }
}

export async function createUserServiceAccount(
  admin: ServiceAccountAdmin,
  userName: string,
  data: Record<string, unknown>,
): Promise<{ credentials: ServiceAccountCredentials }> {
  return {
    credentials: await createServiceAccount(admin, { ...data, targetUser: userName }),
  }
}
