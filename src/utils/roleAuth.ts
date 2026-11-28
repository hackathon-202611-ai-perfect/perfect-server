// 직급 권한 유틸: admin(3) > lead(2) > member(1)
import type { MemberRole } from '../types/task.ts';

export const ROLE_LEVEL: Record<MemberRole, number> = {
  admin: 3,
  lead: 2,
  member: 1,
};

export function getRoleLevel(role: string): number {
  return ROLE_LEVEL[role as MemberRole] ?? 0;
}

// 지시자 레벨이 대상자 레벨보다 높아야 배정 가능
export function canAssign(authorRole: string, targetRole: string): boolean {
  return getRoleLevel(authorRole) > getRoleLevel(targetRole);
}
