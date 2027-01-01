import type { AdminV3Client } from "./admin-v3-client"
import { ADMIN_V3_ENDPOINTS } from "./admin-v3-client"
import { loadRuntimeConfig } from "./runtime-config"

export interface PolicyBindingSnapshot {
  kind: string
  target: string
  policies: string[]
  revision: string
  conditional: boolean
}

export interface IamRelationshipsSnapshot {
  kind: string
  target: string
  state: string
  revision: string
  expiresAt: string
  affectedAccessKeys: string[]
  [key: string]: unknown
}

export interface IamMutationOptions {
  distributedErasure?: boolean
  expectedRevision?: string
}

async function isDistributedErasure(options?: IamMutationOptions): Promise<boolean> {
  if (typeof options?.distributedErasure === "boolean") return options.distributedErasure
  const runtime = await loadRuntimeConfig()
  return runtime.capabilities.distributedErasure === true
}

export async function getPolicyBindings(
  admin: AdminV3Client,
  kind: "user" | "group",
  target: string,
): Promise<PolicyBindingSnapshot> {
  return admin.getJson<PolicyBindingSnapshot>(ADMIN_V3_ENDPOINTS.iamPolicyBindings, {
    params: { kind, target },
  })
}

export async function replacePolicyBindings(
  admin: AdminV3Client,
  kind: "user" | "group",
  target: string,
  policies: string[],
  options?: IamMutationOptions,
): Promise<PolicyBindingSnapshot> {
  const normalized = [...new Set(policies.map((name) => name.trim()).filter(Boolean))].sort()
  if (await isDistributedErasure(options)) {
    await admin.putJson(
      ADMIN_V3_ENDPOINTS.setUserOrGroupPolicy,
      {},
      {
        params: {
          policyName: normalized.join(","),
          userOrGroup: target,
          isGroup: kind === "group" ? "true" : "false",
        },
      },
    )
    return {
      kind,
      target,
      policies: normalized,
      revision: "",
      conditional: false,
    }
  }
  if (options?.expectedRevision) {
    return admin.putJson<PolicyBindingSnapshot>(
      ADMIN_V3_ENDPOINTS.iamPolicyBindings,
      { policies: normalized },
      {
        params: { kind, target },
        headers: { "X-OpenStor-IAM-If-Match": options.expectedRevision },
      },
    )
  }
  const snapshot = await getPolicyBindings(admin, kind, target)
  if (!snapshot.conditional || !snapshot.revision) {
    throw new Error("This server cannot safely replace policy bindings")
  }
  return admin.putJson<PolicyBindingSnapshot>(
    ADMIN_V3_ENDPOINTS.iamPolicyBindings,
    { policies: normalized },
    {
      params: { kind, target },
      headers: { "X-OpenStor-IAM-If-Match": snapshot.revision },
    },
  )
}

async function getIamRelationship(
  admin: AdminV3Client,
  kind: "user" | "group" | "service-account",
  target: string,
): Promise<IamRelationshipsSnapshot> {
  return admin.getJson<IamRelationshipsSnapshot>(ADMIN_V3_ENDPOINTS.iamRelationships, {
    params: { kind, target },
  })
}

async function conditionalRelationshipPut<T>(
  admin: AdminV3Client,
  endpoint: string,
  kind: "user" | "group" | "service-account",
  target: string,
  body: unknown,
): Promise<T> {
  const snapshot = await getIamRelationship(admin, kind, target)
  if (!snapshot.revision || !snapshot.expiresAt) {
    throw new Error("Authoritative IAM relationship snapshot is unavailable")
  }
  return admin.putJson<T>(endpoint, body, {
    params: { kind, target },
    headers: {
      "X-OpenStor-IAM-Impact-If-Match": snapshot.revision,
      "X-OpenStor-IAM-Impact-Expires": snapshot.expiresAt,
    },
  })
}

export async function mutateGroupRelationship(
  admin: AdminV3Client,
  action: "group.add-members" | "group.remove-members" | "group.enable" | "group.disable" | "group.delete",
  target: string,
  members: string[] = [],
  options?: IamMutationOptions,
): Promise<unknown> {
  if (await isDistributedErasure(options)) {
    switch (action) {
      case "group.delete":
        return admin.putJson(ADMIN_V3_ENDPOINTS.updateGroupMembers, {
          group: target,
          members: [],
          isRemove: true,
        })
      case "group.add-members":
        return admin.putJson(ADMIN_V3_ENDPOINTS.updateGroupMembers, {
          group: target,
          members,
          isRemove: false,
        })
      case "group.remove-members":
        return admin.putJson(ADMIN_V3_ENDPOINTS.updateGroupMembers, {
          group: target,
          members,
          isRemove: true,
        })
      case "group.enable":
        return admin.putJson(ADMIN_V3_ENDPOINTS.setGroupStatus, {}, { params: { group: target, status: "enabled" } })
      case "group.disable":
        return admin.putJson(ADMIN_V3_ENDPOINTS.setGroupStatus, {}, { params: { group: target, status: "disabled" } })
    }
  }
  return conditionalRelationshipPut(admin, ADMIN_V3_ENDPOINTS.iamRelationshipGroups, "group", target, {
    action,
    target,
    ...(members.length ? { members } : {}),
  })
}
