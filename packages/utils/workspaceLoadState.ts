export interface WorkspaceLoadState {
  ready: boolean;
  hasData: boolean;
  refreshing: boolean;
  error: string | null;
}

export type WorkspaceLoadAction =
  | { type: 'start' }
  | { type: 'success' }
  | { type: 'failure'; error: string }
  | { type: 'reset' };

export const initialWorkspaceLoadState: WorkspaceLoadState = {
  ready: false,
  hasData: false,
  refreshing: false,
  error: null
};

/** True only for the request generation that still owns the resource. */
export function isLatestRequest(activeGeneration: number, requestGeneration: number): boolean {
  return activeGeneration === requestGeneration;
}

/** Shared request lifecycle used by the Client and Admin portal shells. */
export function workspaceLoadReducer(state: WorkspaceLoadState, action: WorkspaceLoadAction): WorkspaceLoadState {
  switch (action.type) {
    case 'start':
      return { ...state, ready: state.hasData, refreshing: state.hasData, error: null };
    case 'success':
      return { ready: true, hasData: true, refreshing: false, error: null };
    case 'failure':
      return { ready: true, hasData: state.hasData, refreshing: false, error: action.error };
    case 'reset':
      return initialWorkspaceLoadState;
  }
}
