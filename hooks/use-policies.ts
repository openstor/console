"use client"

import { useCallback } from "react"
import { useAdmin } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import { getPolicyBindings, replacePolicyBindings } from "@/lib/admin-iam"
import { normalizePolicyStatements } from "@/lib/user-policy"

export function usePolicies() {
  const admin = useAdmin()

  const listPolicies = useCallback(async () => admin.getJson(ADMIN_V3_ENDPOINTS.listCannedPolicies), [admin])

  const addPolicy = useCallback(
    async (name: string, data: unknown) => {
      const body = typeof data === "string" ? JSON.parse(data) : data
      return admin.putJson(ADMIN_V3_ENDPOINTS.addCannedPolicy, body, { params: { name } })
    },
    [admin],
  )

  const getPolicy = useCallback(
    async (policyName: string) => admin.getJson(ADMIN_V3_ENDPOINTS.infoCannedPolicy, { params: { name: policyName } }),
    [admin],
  )

  const removePolicy = useCallback(
    async (policyName: string) =>
      admin.deleteJson(ADMIN_V3_ENDPOINTS.removeCannedPolicy, { params: { name: policyName } }),
    [admin],
  )

  const listUsersForPolicy = useCallback(
    async (policyName: string) => {
      const users = await admin.getEncryptedJson<Record<string, { policyName?: string }>>(ADMIN_V3_ENDPOINTS.listUsers)
      return Object.entries(users ?? {})
        .filter(([, info]) => (info?.policyName ?? "").split(",").includes(policyName))
        .map(([accessKey]) => accessKey)
    },
    [admin],
  )

  const listGroupsForPolicy = useCallback(async () => admin.getJson(ADMIN_V3_ENDPOINTS.groups), [admin])

  const setPolicyMultiple = useCallback(
    async (data: Record<string, unknown>) => {
      const policies = Array.isArray(data.policyName)
        ? data.policyName.filter((item): item is string => typeof item === "string")
        : []
      const targets = Array.isArray(data.userOrGroup)
        ? data.userOrGroup.filter((item): item is string => typeof item === "string")
        : typeof data.userOrGroup === "string"
          ? [data.userOrGroup]
          : []
      const isGroup = Boolean(data.isGroup)
      for (const target of targets) {
        await replacePolicyBindings(admin, isGroup ? "group" : "user", target, policies)
      }
      return null
    },
    [admin],
  )

  const setUserOrGroupPolicy = useCallback(
    async (data: { policyName?: string[]; userOrGroup?: string; isGroup?: boolean; expectedRevision?: string }) => {
      const target = data.userOrGroup
      if (!target) return null
      const policies = Array.isArray(data.policyName) ? data.policyName.filter(Boolean) : []
      return replacePolicyBindings(admin, data.isGroup ? "group" : "user", target, policies, {
        expectedRevision: data.expectedRevision,
      })
    },
    [admin],
  )

  const getPolicyByUserName = useCallback(
    async (userName: string) => {
      const userInfo = (await admin.getJson<{ policyName?: string; memberOf?: string[] }>(ADMIN_V3_ENDPOINTS.userInfo, {
        params: { accessKey: userName },
      })) as { policyName?: string; memberOf?: string[] }
      const directPolicyNames = userInfo?.policyName?.split(",").filter(Boolean) ?? []
      const memberOf = userInfo?.memberOf ?? []
      const groupPoliciesMap: Record<string, string[]> = {}
      if (memberOf.length > 0) {
        await Promise.all(
          memberOf.map(async (groupName) => {
            const groupInfo = (await admin.getJson<{ policy?: string }>(ADMIN_V3_ENDPOINTS.group, {
              params: { group: groupName },
            })) as { policy?: string }
            const groupPolicyNames = groupInfo.policy?.split(",").filter(Boolean) ?? []
            if (groupPolicyNames.length > 0) groupPoliciesMap[groupName] = groupPolicyNames
          }),
        )
      }
      const allPolicyNames = new Set<string>()
      directPolicyNames.forEach((name) => allPolicyNames.add(name))
      Object.values(groupPoliciesMap).forEach((names) => names.forEach((name) => allPolicyNames.add(name)))
      const statements: Record<string, unknown>[] = []
      if (allPolicyNames.size > 0) {
        await Promise.all(
          Array.from(allPolicyNames).map(async (policyName) => {
            const policyInfo = await getPolicy(policyName)
            const record = policyInfo as Record<string, unknown>
            const policy = record?.policy ?? policyInfo
            statements.push(...normalizePolicyStatements(policyName, policy ?? {}))
          }),
        )
      }
      return { ID: "", Version: "2012-10-17", Statement: statements }
    },
    [admin, getPolicy],
  )

  const getUserPolicyBindings = useCallback(
    async (userName: string) => getPolicyBindings(admin, "user", userName),
    [admin],
  )

  return {
    listPolicies,
    getUserPolicyBindings,
    getPolicy,
    addPolicy,
    removePolicy,
    listUsersForPolicy,
    listGroupsForPolicy,
    setPolicyMultiple,
    setUserOrGroupPolicy,
    getPolicyByUserName,
  }
}
