import type { ProgramDefinition } from "@/programs";
import { BETA_BILLING, priceRows } from "@/programs/pricing";
import { Card } from "./components";

/** A desk's published price by headcount. */
export function PriceCard({ program }: { program: ProgramDefinition }) {
  return (
    <Card title="Price">
      <table className="data-table w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-2">Size</th>
            <th>Price</th>
            <th className="text-right">Invoiced yearly</th>
          </tr>
        </thead>
        <tbody>
          {priceRows(program.pricing).map((r) => (
            <tr key={r.size}>
              <td className="py-1.5">{r.size}</td>
              <td className="font-bold">{r.price}</td>
              <td className="text-right tabular-nums">{r.yearly ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 max-w-[72ch] text-sm">{program.pricing.basis ?? "One flat price per FAA certificate. No setup fee."}</p>
      {program.status === "beta" && <p className="mt-2 max-w-[72ch] text-sm font-bold">{BETA_BILLING}</p>}
    </Card>
  );
}
