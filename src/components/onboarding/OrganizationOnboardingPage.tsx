import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, GraduationCap, Sparkles } from 'lucide-react';
import { BackNavButton } from '../layout/BackNavButton';

export const OrganizationOnboardingPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-[calc(100vh-12rem)] py-4 sm:py-8 px-2 sm:px-4">
      <div className="max-w-3xl mx-auto space-y-8">
        <div>
          <BackNavButton fallbackPath="/onboarding" label="Back to Workspace Selection" />
        </div>

        <div className="text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-purple-100 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300">
            <Sparkles className="h-3.5 w-3.5" />
            Organization Admin Setup
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            What kind of organization are you setting up?
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Choose the organization type that best describes the company or institution you represent.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <button
            type="button"
            onClick={() => navigate('/onboarding/enterprise')}
            className="text-left bg-white dark:bg-slate-800 rounded-2xl p-6 border border-slate-200 dark:border-slate-700 shadow-lg hover:border-blue-500 transition-all min-h-[220px] flex flex-col justify-between"
          >
            <div className="space-y-4">
              <div className="inline-flex p-3 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
                <Building2 className="h-7 w-7" />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">Company or Business</h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Set up a business, agency, startup, or company workspace for hiring and managing professional talent.
                </p>
              </div>
            </div>
            <span className="pt-5 flex items-center justify-between text-sm font-semibold text-blue-600 dark:text-blue-400">
              Continue with company setup <ArrowRight className="h-4 w-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/onboarding/institution')}
            className="text-left bg-white dark:bg-slate-800 rounded-2xl p-6 border border-slate-200 dark:border-slate-700 shadow-lg hover:border-purple-500 transition-all min-h-[220px] flex flex-col justify-between"
          >
            <div className="space-y-4">
              <div className="inline-flex p-3 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400">
                <GraduationCap className="h-7 w-7" />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">Educational Institution</h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Set up a school, university, or training provider to manage its organization profile and eligible credential workflows. Verification and permissions are handled separately.
                </p>
              </div>
            </div>
            <span className="pt-5 flex items-center justify-between text-sm font-semibold text-purple-600 dark:text-purple-400">
              Continue with institution setup <ArrowRight className="h-4 w-4" />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
