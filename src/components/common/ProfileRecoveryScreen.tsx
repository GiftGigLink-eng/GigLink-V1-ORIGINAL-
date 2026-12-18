import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ProfileRecoveryScreenProps {
  message: string | null;
  onRetry: () => void;
  onSignOut: () => void;
}

export const ProfileRecoveryScreen: React.FC<ProfileRecoveryScreenProps> = ({
  message,
  onRetry,
  onSignOut,
}) => {
  return (
    <div
      id="profile-recovery-screen"
      className="w-full min-h-[40vh] flex items-center justify-center p-6"
    >
      <div className="max-w-md w-full rounded-2xl border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-900 p-6 text-center shadow-sm">
        <AlertTriangle className="h-8 w-8 mx-auto text-amber-600" />
        <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
          Your profile could not be loaded
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          {message || 'Your authentication session is still active. Retry profile recovery or sign out.'}
        </p>
        <div className="mt-5 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={onRetry}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700"
          >
            <RefreshCw className="h-4 w-4" />
            Retry profile
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-3 text-sm font-bold text-slate-700 dark:text-slate-200"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
};
