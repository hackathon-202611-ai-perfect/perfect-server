// 업무지시 체크리스트 도메인 타입

export type MemberRole = 'admin' | 'lead' | 'member';

export interface Member {
  id: string;
  name: string;
  role: MemberRole;
  team_id: string;
  desk_position: unknown;
  currentTaskCount: number;
}

export type Priority = 'HIGH' | 'MEDIUM' | 'LOW';
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';

export interface TaskDraft {
  title: string;
  assigneeId: string | null;
  assigneeName: string;
  priority: Priority;
  due: string | null;
  done_criteria: string;
  attachedFiles: string[];
  needs_confirm: boolean;
  workload_warning: string | null;
}

export interface InstructRequest {
  authorId: string;
  text: string;
  attachedFileNames?: string[];
}

export interface AssignRequest {
  authorId: string;
  instructionText: string;
  tasks: TaskDraft[];
}

export interface SavedTask {
  id: string;
  instruction_id: string;
  assignee_id: string | null;
  title: string;
  priority: Priority;
  done_criteria: string;
  due: string | null;
  status: TaskStatus;
  created_at: string;
}

export interface AssignResult {
  instruction_id: string;
  tasks: SavedTask[];
}
