import type { Metadata } from "next";
import { ProductPage } from "@/ui/product-page";

export const metadata: Metadata = {
  title: "Monthly nonprofit books — easier.company",
  description: "See your nonprofit's statements of activities and financial position from a trial balance.",
};

// The session and the access mode are read per request.
export const dynamic = "force-dynamic";

export default function BooksPage() {
  return (
    <ProductPage
      slug="books"
      does={[
        "Closes your books each month from your ledger.",
        "Prepares statements of activities and financial position for your board.",
        "Uses the same lines as Form 990, so the year-end return follows from the books.",
        "Is reviewed by an accountant before it reaches you.",
      ]}
    />
  );
}
