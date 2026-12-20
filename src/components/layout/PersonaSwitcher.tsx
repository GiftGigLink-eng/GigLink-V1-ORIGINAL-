import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { resolvePrimaryPersona, UserPersona } from '../../types';
import { GraduationCap, BriefcaseBusiness, UserRound, Building2, ShieldCheck } from 'lucide-react';

interface PersonaSwitcherProps {
  compact?: boolean;
}

const PERSONA_PRESENTATION: Record<string, { label: string; icon: React.ReactNode; styles: string }> = {
  learner: {
    label: 'Learner',
    icon: <GraduationCap className="w-4 h-4" />,
    styles: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
  },
  partner: {
    label: 'Partner',
    icon: <BriefcaseBusiness className="w-4 h-4" />,
    styles: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  client: {
    label: 'Client',
    icon: <UserRound className="w-4 h-4" />,
    styles: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
  },
  organization_admin: {
    label: 'Organization Admin',
    icon: <Building2 className="w-4 h-4" />,
    styles: 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
  },
};

export const PersonaSwitcher: React.FC<PersonaSwitcherProps> = ({ compact = false }) => {
  const { user, profile } = useAuth();
  if (!user) return null;

  const persona = resolvePrimaryPersona(profile?.primaryPersona, profile?.activePersona) as UserPersona;
  const presentation = PERSONA_PRESENTATION[persona] || PERSONA_PRESENTATION.learner;

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${presentation.styles}`}
      role="status"
      aria-label={`Primary account identity: ${presentation.label}`}
      title="Your primary GigLink identity is fixed to this account."
    >
      {presentation.icon}
      {!compact && <span>{presentation.label}</span>}
      <ShieldCheck className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
    </div>
  );
};
