export interface UserDto {
  id: string;
  email: string;
  displayName: string | null;
}

export interface AuthContextValue {
  session: string | null;
  user: UserDto | null;
  isLoading: boolean;
  signIn: (googleIdToken: string) => Promise<void>;
  /** E2E test login; dev builds only (throws otherwise). */
  devSignIn: (account: 'A' | 'B', reset?: boolean) => Promise<void>;
  signOut: () => void;
}
