import type { Metadata } from "next";
import { ProductPage } from "@/ui/product-page";

export const metadata: Metadata = {
  title: "Form 990 preparation — easier.company",
  description: "See which Form 990 your nonprofit files, and your numbers on its lines, from a trial balance.",
};

// The session and the access mode are read per request.
export const dynamic = "force-dynamic";

export default function Form990Page() {
  return (
    <ProductPage
      slug="form-990"
      does={[
        "Places every account on its IRS line and ties out the totals.",
        "Works out which form and schedules you must file.",
        "Prepares Form 990 or 990-EZ and its schedules from your books and your answers.",
        "Goes to an enrolled agent or CPA, who reviews and signs the return.",
      ]}
    />
  );
}
