// 업무지시 체크리스트 도메인 타입

export interface Member {
  id: string;
  name: string;
  role: string;
  team_id: string;
  desk_position: unknown;
  currentTaskCount: number;
  // 부하 지표 선택 필드 (workloadService에서 추가)
  dueToday?: number;
  dueTomorrow?: number;
  overdue?: number;
  level?: string;
  presence?: string;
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
  text: string;
  attachedFileNames?: string[];
}

export interface AssignRequest {
  instructionText: string;
  tasks: TaskDraft[];
  /** 추천 수락/거절 이벤트 기록용 선택 필드 */
  recommendation?: {
    shownAlternativeId: string | null;
    accepted: boolean;
  };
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
  attachedFiles?: string[];
  created_at: string;
}

export interface AssignResult {
  instruction_id: string;
  tasks: SavedTask[];
}
