import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { getMyApplications } from '../../../lib/opportunityService';
import { OpportunityApplication, PartnerServiceOffering } from '../../../types';
import {
  ArrowRight,
  BriefcaseBusiness,
  CheckCircle2,
  CircleUserRound,
  FileCheck2,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export const PartnerDashboardPage: React.FC = () => {
  const { user, profile, passport, unifiedProfile } = useAuth();
  const [applications, setApplications] = useState<OpportunityApplication[]>([]);
  const [applicationsLoading, setApplicationsLoading] = useState(true);

  const services = useMemo<PartnerServiceOffering[]>(
    () => (passport?.partnerServices || unifiedProfile?.partnerServices || []).filter((service) => service.isActive !== false),
    [passport?.partnerServices, unifiedProfile?.partnerServices]
  );
  const trustScore = passport?.metrics?.verificationScore ?? unifiedProfile?.trustScore;
  const identityVerified = passport?.identityVerified === true || unifiedProfile?.identityVerified === true;

  useEffect(() => {
    let isCurrent = true;
    async function loadPartnerApplications() {
      if (!user) {
        setApplicationsLoading(false);
        return;
      }
      setApplicationsLoading(true);
      try {
        const result = await getMyApplications(user.uid);
        if (isCurrent) setApplications(result);
      } catch (error) {
        console.error('Unable to load partner proposals:', error);
        if (isCurrent) setApplications([]);
      } finally {
        if (isCurrent) setApplicationsLoading(false);
      }
    }
    void loadPartnerApplications();
    return () => {
      isCurrent = false;
    };
  }, [user]);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-emerald-950 via-emerald-900 to-slate-950 p-6 text-white shadow-xl sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="relative z-10 flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="max-w-2xl space-y-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-300/25 bg-emerald-400/10 px-3 py-1 text-xs font-semibold text-emerald-100">
              <BriefcaseBusiness className="h-3.5 w-3.5" />
              Professional Partner Workspace
            </span>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                Welcome back, {profile?.displayName || 'Partner'}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-100/80">
                Manage the services you offer, build client confidence, and follow every opportunity from proposal to delivery.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link to="/profile" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-emerald-950 transition hover:bg-emerald-50">
                Manage Profile & Services <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/talent/opportunities" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-white/15">
                Find Opportunities
              </Link>
            </div>
          </div>
          <div className="flex min-w-[190px] items-center gap-3 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur">
            <div className="rounded-xl bg-emerald-400/15 p-3 text-emerald-200">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="text-xs font-bold text-white">{identityVerified ? 'Identity verified' : 'Identity not verified'}</div>
              <div className="mt-1 text-[11px] text-emerald-100/70">Trust Passport status</div>
            </div>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Active Services</span>
            <BriefcaseBusiness className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-3 text-3xl font-black text-slate-900 dark:text-white">{services.length}</div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Services listed on your profile</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">My Proposals</span>
            <FileCheck2 className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-3 text-3xl font-black text-slate-900 dark:text-white">{applicationsLoading ? '—' : applications.length}</div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Applications submitted from this account</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Trust Score</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-3 text-3xl font-black text-slate-900 dark:text-white">{typeof trustScore === 'number' ? trustScore : '—'}</div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Based on recorded profile evidence</div>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Your Services</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">The professional services clients can learn about from your profile.</p>
          </div>
          <Link to="/profile" className="inline-flex min-h-[40px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
            Manage services <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {services.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-slate-900">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Plus className="h-5 w-5" />
            </div>
            <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">Add your first service</h3>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Describe what you offer, the outcomes clients can expect, and the skills you bring to the work.
            </p>
            <Link to="/profile" className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700">
              Set up your services <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {services.slice(0, 4).map((service) => (
              <article key={service.id} className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">{service.category}</div>
                    <h3 className="mt-1 truncate text-sm font-bold text-slate-900 dark:text-white">{service.title}</h3>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> Active
                  </span>
                </div>
                <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{service.description}</p>
                {service.skillsOffered && service.skillsOffered.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {service.skillsOffered.slice(0, 4).map((skill) => (
                      <span key={skill} className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{skill}</span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Link to="/talent/applications" className="group flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-emerald-400 hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-sky-50 p-3 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"><FileCheck2 className="h-5 w-5" /></div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Review Your Proposals</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Track applications and client responses.</p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-1" />
        </Link>
        <Link to="/talent/milestones" className="group flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-emerald-400 hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-emerald-50 p-3 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"><CircleUserRound className="h-5 w-5" /></div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Active Engagements</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Follow accepted work through delivery and handoff.</p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-1" />
        </Link>
      </section>

      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        <p>Your Partner identity is fixed to this account. You can update your services and professional profile, but changing your primary identity requires the proper account or membership process.</p>
      </div>
    </div>
  );
};
