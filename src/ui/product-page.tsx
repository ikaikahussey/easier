import { siteIsOpen } from "@/core/services/auth";
import { productStatus } from "@/launch";
import { getProduct } from "@/products";
import { Card, PageTitle, Shell } from "./components";
import { CountView } from "./count-view";
import { PreviewForm } from "./preview-form";
import { currentActor } from "./session";

/** A product's public page: what it is, and a preview from the visitor's own books with no account. */
export async function ProductPage({ slug, does }: { slug: string; does: string[] }) {
  const product = getProduct(slug);
  const actor = await currentActor();
  const status = productStatus(product);
  const next = actor
    ? { text: "Open it from your organization page.", label: "Your organizations", href: "/app" }
    : status.open && siteIsOpen()
      ? { text: "Create an account to have it prepared and reviewed.", label: "Create an account", href: "/signup" }
      : { text: "We are not taking this work yet. Leave your email and we will write when it opens.", label: "Tell me when it opens", href: "/#waitlist" };
  return (
    <Shell actor={actor}>
      <CountView line={slug} step="visit" />
      <PageTitle kicker={product.line}>{product.name}</PageTitle>
      <p className="mb-6 max-w-[68ch] text-[17px]">{product.tagline}</p>
      <PreviewForm product={slug} showPrice={siteIsOpen()} next={next} />
      <Card title="What the service does">
        <ul className="list-disc space-y-1 pl-6 text-sm">
          {does.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Card>
    </Shell>
  );
}
