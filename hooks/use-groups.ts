"use client"

import { useCallback } from "react"
import { useAdmin } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import { mutateGroupRelationship } from "@/lib/admin-iam"

export function useGroups() {
  const admin = useAdmin()

  const listGroup = useCallback(async () => admin.getJson(ADMIN_V3_ENDPOINTS.groups), [admin])

  const getGroup = useCallback(
    async (name: string) => admin.getJson(ADMIN_V3_ENDPOINTS.group, { params: { group: name } }),
    [admin],
  )

  const removeGroup = useCallback(
    async (name: string) => {
      return mutateGroupRelationship(admin, "group.delete", name)
    },
    [admin],
  )

  const updateGroupStatus = useCallback(
    async (name: string, data: { status: string }) =>
      admin.putJson(ADMIN_V3_ENDPOINTS.setGroupStatus, {}, { params: { group: name, status: data.status } }),
    [admin],
  )

  const updateGroupMembers = useCallback(
    async (data: { group: string; members: string[]; isRemove: boolean; groupStatus?: string }) =>
      admin.putJson(ADMIN_V3_ENDPOINTS.updateGroupMembers, {
        group: data.group,
        members: data.members,
        isRemove: data.isRemove,
      }),
    [admin],
  )

  return {
    listGroup,
    getGroup,
    removeGroup,
    updateGroupStatus,
    updateGroupMembers,
  }
}
