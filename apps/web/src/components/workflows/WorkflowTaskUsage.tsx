import { useAtomValue } from "@effect/atom-react";
import { keptProviderTurns } from "@t3tools/client-runtime/state/context-window";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { environmentThreadDetails } from "../../state/threads";
import { summarizeThreadUsage, type ThreadUsage } from "./workflowTaskDetail.logic";

export interface TaskThread {
  readonly ref: ScopedThreadRef;
  /** The steps that ran in it, such as build and repair-1 in the builder's one thread. */
  readonly label: string;
}

/** `null` while the thread is not loaded, so a total never counts what it has not read. */
const threadUsagesAtom = Atom.family((keys: string) =>
  Atom.make((get): ReadonlyArray<ThreadUsage | null> =>
    keys === ""
      ? []
      : keys.split("\u0001").map((key) => {
          const projection = get(
            environmentThreadDetails.quietThreadAtom(parseThreadKey(key)),
          )?.projection;
          return projection === undefined
            ? null
            : summarizeThreadUsage(keptProviderTurns(projection), projection.providerThreads);
        }),
  ),
);

const formatTokens = (value: number, locale: string | undefined) =>
  new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 2 }).format(value);

const money = (amount: number, currency: string, locale: string | undefined) => {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
};

/**
 * What each agent thread of the task used, as its provider counted it. A cost shows only when the
 * provider reported one; there is no estimate from a price list, so an unpriced thread says so.
 */
export function WorkflowTaskUsage({
  threads,
  ended,
}: {
  readonly threads: ReadonlyArray<TaskThread>;
  readonly ended: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const usages = useAtomValue(
    threadUsagesAtom(threads.map((thread) => threadKey(thread.ref)).join("\u0001")),
  );
  if (threads.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {ended ? gt`No agent ran in this task.` : gt`No agent has run yet.`}
      </p>
    );
  }
  const loaded = usages.flatMap((usage) => (usage === null ? [] : [usage]));
  const total = loaded.reduce(
    (sum, usage) => ({
      input: sum.input + usage.inputTokens,
      output: sum.output + usage.outputTokens,
    }),
    { input: 0, output: 0 },
  );
  const priced = loaded.flatMap((usage) => (usage.cost === null ? [] : [usage.cost]));
  const everyPriced = loaded.length === threads.length && priced.length === threads.length;
  const sameCurrency = priced.every((cost) => cost.currency === priced[0]?.currency);
  const tokens = (value: number) => formatTokens(value, locale);

  const costText = (usage: ThreadUsage | null) => {
    if (usage === null) return gt`Loading…`;
    if (usage.turns === 0) return gt`No turns yet`;
    if (usage.cost === null) return gt`Not reported`;
    const amount = money(usage.cost.amount, usage.cost.currency, locale);
    return usage.cost.complete ? amount : gt`at least ${{ amount }}`;
  };

  return (
    <div className="flex flex-col gap-2 text-xs">
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">{gt`Usage per agent thread`}</caption>
        <thead>
          <tr className="text-start text-muted-foreground">
            <th scope="col" className="w-[34%] pb-1 text-start font-normal">
              {gt({ context: "usage table column: the agent's role" })`Agent`}
            </th>
            <th scope="col" className="pb-1 text-end font-normal">
              {gt({ context: "usage table column: tokens read, including cache" })`Input`}
            </th>
            <th scope="col" className="pb-1 text-end font-normal">
              {gt({ context: "usage table column: tokens written" })`Output`}
            </th>
            <th scope="col" className="pb-1 text-end font-normal">
              {gt({ context: "usage table column: money spent" })`Cost`}
            </th>
          </tr>
        </thead>
        <tbody>
          {threads.map((thread, index) => {
            const usage = usages[index] ?? null;
            return (
              <tr key={threadKey(thread.ref)} className="border-t">
                <th scope="row" className="truncate py-1 text-start font-medium">
                  {thread.label}
                </th>
                <td className="py-1 text-end tabular-nums">
                  {usage === null || usage.turns === 0 ? "–" : tokens(usage.inputTokens)}
                </td>
                <td className="py-1 text-end tabular-nums">
                  {usage === null || usage.turns === 0 ? "–" : tokens(usage.outputTokens)}
                </td>
                <td className="py-1 text-end text-muted-foreground tabular-nums">
                  {costText(usage)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t font-medium">
            <th scope="row" className="py-1 text-start font-medium">
              {gt`Total`}
            </th>
            <td className="py-1 text-end tabular-nums">{tokens(total.input)}</td>
            <td className="py-1 text-end tabular-nums">{tokens(total.output)}</td>
            <td className="py-1 text-end tabular-nums">
              {everyPriced && sameCurrency && priced[0] !== undefined
                ? money(
                    priced.reduce((sum, cost) => sum + cost.amount, 0),
                    priced[0].currency,
                    locale,
                  )
                : gt`Not reported`}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="text-muted-foreground">
        {loaded.length < threads.length
          ? gt`Counts what has loaded so far.`
          : priced.length === 0
            ? gt`The provider reported no cost for this work, so none is shown. Tokens are as it counted them; input includes cache.`
            : gt`Cost is what the provider reported. Tokens are as it counted them; input includes cache.`}
      </p>
    </div>
  );
}
