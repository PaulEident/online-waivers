import { prisma } from "./prisma";

export interface VolunteerProfile {
  email: string;
  name: string;
  familyMembers: { firstName: string; lastName: string }[];
}

/**
 * Who this (verified) email is within an org, built from their signed
 * waivers: the signer's name plus every family member listed on any waiver.
 * Returns null when the email has no waiver for the org.
 */
export async function getVolunteerProfile(orgId: string, email: string): Promise<VolunteerProfile | null> {
  const waivers = await prisma.waiver.findMany({
    where: { email: { equals: email, mode: "insensitive" }, event: { orgId } },
    select: { firstName: true, lastName: true, familyMembers: true },
    orderBy: { createdAt: "desc" },
  });
  if (waivers.length === 0) return null;

  const seen = new Set<string>();
  const familyMembers: { firstName: string; lastName: string }[] = [];
  for (const waiver of waivers) {
    const members = (waiver.familyMembers as Array<{ firstName: string; lastName: string }> | null) || [];
    for (const m of members) {
      if (!m?.firstName || !m?.lastName) continue;
      const key = `${m.firstName.toLowerCase()}|${m.lastName.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        familyMembers.push({ firstName: m.firstName, lastName: m.lastName });
      }
    }
  }
  return {
    email: email.toLowerCase(),
    name: `${waivers[0].firstName} ${waivers[0].lastName}`,
    familyMembers,
  };
}

/**
 * Canonical family-member name if `name` is on the profile ("" = the signer),
 * or null if it isn't — callers must reject names not on a waiver.
 */
export function matchFamilyMember(profile: VolunteerProfile, name: string | null | undefined): string | null {
  const wanted = (name || "").trim().toLowerCase();
  if (!wanted) return "";
  const fm = profile.familyMembers.find((m) => `${m.firstName} ${m.lastName}`.toLowerCase() === wanted);
  return fm ? `${fm.firstName} ${fm.lastName}` : null;
}
