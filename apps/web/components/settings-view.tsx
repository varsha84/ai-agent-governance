import {
  frameworkScope,
  profileAnswers,
  type FrameworkScope,
  type OrganisationProfile,
} from "@trappetarn/controls";
import { frameworkLabel, fullDate } from "./format";
import { cx } from "./ui";
import { PageHead } from "./page-head";

const SCOPE: Record<FrameworkScope, { label: string; st: string }> = {
  required: { label: "Required", st: "bad" },
  voluntary: { label: "Your choice", st: "mut" },
  not_required: { label: "Not required", st: "mut" },
};

/**
 * Setup → Admin settings (ADR 0028, 0046): the organisation profile Runa set, read-only for the
 * client. It decides which frameworks are required on the Agent standards and Compliance Check pages.
 */
export function SettingsView({ profile }: { profile: OrganisationProfile }) {
  const answers = profileAnswers(profile);
  const scopes = frameworkScope(profile);
  return (
    <div className="view">
      <PageHead
        title="Admin settings"
        info="Your organisation profile decides which frameworks are required. Runa sets it at onboarding, so nobody switches a legal duty off by hand."
      />

      <section className="block" aria-labelledby="org-profile">
        <header className="bh">
          <h2 id="org-profile">{profile.organisation}</h2>
          <span>
            Set by {profile.set_by} · {fullDate(profile.set_at)}
          </span>
        </header>
        <div className="rl-scroll">
          <table className="htable">
            <thead>
              <tr>
                <th scope="col">Question</th>
                <th scope="col">Answer</th>
                <th scope="col">What it decides</th>
              </tr>
            </thead>
            <tbody>
              {answers.map((a) => (
                <tr key={a.question}>
                  <th scope="row" className="font-normal">
                    {a.question}
                  </th>
                  <td className="font-semibold whitespace-nowrap">{a.answer}</td>
                  <td className="text-muted-foreground">{a.decides}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          {profile.source === "sample"
            ? "Sample profile of the fictional sample company. Runa replaces it with yours at onboarding."
            : "Something changed, like a merger or a new licence? Ask Runa to update your profile. Every change is dated."}
        </p>
      </section>

      <section className="block" aria-labelledby="org-frameworks">
        <header className="bh">
          <h2 id="org-frameworks">Frameworks</h2>
          <span>what the profile makes required</span>
        </header>
        <div className="rl-scroll">
          <table className="htable">
            <thead>
              <tr>
                <th scope="col">Framework</th>
                <th scope="col">For you</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {scopes.map((s) => (
                <tr key={s.framework}>
                  <th scope="row" className="font-normal">
                    {frameworkLabel(s.framework)}
                  </th>
                  <td>
                    <span className={cx("st", SCOPE[s.scope].st)}>{SCOPE[s.scope].label}</span>
                  </td>
                  <td className="text-muted-foreground">{s.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Required frameworks can&apos;t be switched off on the Agent standards page. Your team
          still decides which policies run and how strict they are.
        </p>
      </section>
    </div>
  );
}
