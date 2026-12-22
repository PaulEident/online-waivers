/** Status banners shown at the top of the public volunteer pages. */
export default function VolunteerPageNotice({ link, signed }: { link?: string; signed?: string }) {
  if (link === "expired") {
    return (
      <div role="status" className="mb-4 bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
        That email link has expired. Enter your email below and we&apos;ll send you a new code.
      </div>
    );
  }
  if (signed === "1") {
    return (
      <div role="status" className="mb-4 bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800">
        Your waiver is signed. Now pick a volunteer shift below.
      </div>
    );
  }
  return null;
}
