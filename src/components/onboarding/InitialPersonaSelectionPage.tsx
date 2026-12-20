import React from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { GraduationCap, BriefcaseBusiness, UserRound, Building2, ArrowRight, ShieldCheck } from 'lucide-react';
import { UserPersona } from '../../types';
import { useAuth } from '../../context/AuthContext';

interface PersonaOption {
  id: UserPersona;
  title: string;
  audience: string;
  description: string;
  outcome: string;
  targetWizard: '/onboarding/talent' | '/onboarding/profile?persona=partner' | '/onboarding/creator' | '/onboarding/organization';
  icon: React.ReactNode;
  accent: string;
}

const PERSONA_OPTIONS: PersonaOption[] = [
  {
    id: 'learner',
    title: 'Learner',
    audience: 'Build your professional path',
    description: 'You are developing your skills, building experience, or preparing to take on professional opportunities.',
    outcome: 'Create your professional profile and Trust Passport',
    targetWizard: '/onboarding/talent',
    icon: <GraduationCap className="h-6 w-6" />,
    accent: 'indigo',
  },
  {
    id: 'partner',
    title: 'Partner',
    audience: 'Offer professional services',
    description: 'You work independently and want to present your expertise, publish services, and work with clients.',
    outcome: 'Set up your profile and first service offering',
    targetWizard: '/onboarding/profile?persona=partner',
    icon: <BriefcaseBusiness className="h-6 w-6" />,
    accent: 'emerald',
  },
  {
    id: 'client',
    title: 'Client',
    audience: 'Find and hire professionals',
    description: 'You need work done and want to discover professionals, publish opportunities, and manage engagements.',
    outcome: 'Set up your client profile and hiring interests',
    targetWizard: '/onboarding/creator',
    icon: <UserRound className="h-6 w-6" />,
    accent: 'blue',
  },
  {
    id: 'organization_admin',
    title: 'Organization Admin',
    audience: 'Represent a company or institution',
    description: 'You are setting up a workspace for an organization to coordinate its professional or educational activities.',
    outcome: 'Create an organization profile and request verification',
    targetWizard: '/onboarding/organization',
    icon: <Building2 className="h-6 w-6" />,
    accent: 'violet',
  },
];

const ACCENTS: Record<string, string> = {
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800 group-hover:border-indigo-400',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 group-hover:border-emerald-400',
  blue: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800 group-hover:border-blue-400',
  violet: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800 group-hover:border-violet-400',
};

export const InitialPersonaSelectionPage: React.FC = () => {
  const navigate = useNavigate();
  const { profile } = useAuth();

  if (profile?.onboardingCompleted === true) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="min-h-[calc(100vh-12rem)] py-5 sm:py-9 px-2 sm:px-4">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            Your GigLink account
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            How will you use GigLink?
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
            Choose the identity that best describes what you want to do. We’ll set up the right workspace and tools for that role.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
          {PERSONA_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => navigate(option.targetWizard)}
              className="group w-full text-left bg-white dark:bg-slate-800 rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 min-h-[224px] flex flex-col"
              aria-label={`Choose ${option.title}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className={`p-3 rounded-xl border ${ACCENTS[option.accent]}`}>
                  {option.icon}
                </div>
                <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">SELECT ROLE</span>
              </div>

              <div className="mt-5 flex-1">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">{option.title}</h2>
                <p className="mt-1 text-sm font-semibold text-slate-700 dark:text-slate-300">{option.audience}</p>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{option.description}</p>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{option.outcome}</span>
                <ArrowRight className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400 transition-transform group-hover:translate-x-1" />
              </div>
            </button>
          ))}
        </div>

        <div className="max-w-3xl mx-auto flex items-start gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/60 px-4 py-3.5">
          <ShieldCheck className="h-5 w-5 mt-0.5 shrink-0 text-slate-500 dark:text-slate-400" />
          <p className="text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            <span className="font-semibold text-slate-800 dark:text-slate-200">Choose carefully:</span> your primary identity is attached to your account and its permissions. It cannot be switched from a dropdown after setup. If your circumstances change, contact support about the correct account or membership process.
          </p>
        </div>
      </div>
    </div>
  );
};
