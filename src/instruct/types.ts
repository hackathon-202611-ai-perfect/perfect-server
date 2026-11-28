// 업무지시 체크리스트 도메인 타입 정의

export interface Member {
  id: string;
  name: string;
  role: string;
  team_id: string;
  desk_position: unknown;
}

export interface TaskDraft {
  title: string;
  assigneeId: string | null;
  assigneeName: string;
  due: string | null;
  done_criteria: string;
  needs_confirm: boolean;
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
  done_criteria: string;
  due: string | null;
  status: 'TODO';
}
