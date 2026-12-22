import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { shortLinkNotFound } from "@/lib/short-link-404";
import { eventVolunteerPath } from "@/lib/event-links";

// Short volunteer link: /e/ABC123/volunteer → the event's shift signup page.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ shortCode: string }> }
) {
  const { shortCode } = await params;
  const event = await prisma.event.findUnique({
    where: { shortCode: shortCode.toUpperCase() },
    include: { org: { select: { slug: true } } },
  });
  if (!event) return shortLinkNotFound(shortCode);
  redirect(eventVolunteerPath(event.org.slug, event.slug));
}
