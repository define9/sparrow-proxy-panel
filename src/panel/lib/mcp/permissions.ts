/**
 * MCP 权限计算：实际权限 = Token scopes ∩ 账号角色权限点。
 *
 * 角色权限里的 `'*'`（superadmin）视为全集，此时直接取 scopes。
 * 纯函数，不碰数据库，供 service 与测试共用。
 */
export function intersectPermissions(scopes: string[], rolePermissions: string[]): string[] {
  if (rolePermissions.includes('*')) return [...scopes]
  return scopes.filter((scope) => rolePermissions.includes(scope))
}
