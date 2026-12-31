import { Card, PageTitle, Shell } from "@/ui/components";

/**
 * A private test link that is wrong, replaced, turned off or expired. The page cannot say which,
 * because the link is the only credential, but it can say what to do next.
 */
export default function TakerLinkNotFound() {
  return (
    <Shell>
      <PageTitle kicker="Private test link">This link does not open a test page</PageTitle>
      <Card title="What to do">
        <p className="text-sm">
          The link may have been replaced, turned off or expired, or part of its address may be missing. Ask the person who gave it to you for a new one. Nothing you already submitted is
          lost: your employer keeps your results.
        </p>
      </Card>
    </Shell>
  );
}
