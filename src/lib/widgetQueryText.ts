// Words for how a dashboard widget's logged query differs from the SQL the
// widget keeps, for its Query performance panel.
import { paramNamesIn } from "@/lib/biParams";

/**
 * How the logged statement differs from the widget's SQL, in words; null when
 * it is the widget's SQL. Found on 8080: a widget whose parameters were filled
 * in was said to be wrapped in aggregation and filters.
 */
export function howItRan(logged: string, widgetSql: string): string | null {
  if (logged.trim() === widgetSql.trim()) return null;
  const wrapped = /\bAS\s+_dq\b/i.test(logged);
  const params = paramNamesIn(widgetSql).length > 0;
  if (wrapped && params) {
    return "the widget's SQL with the dashboard's parameters filled in, inside its aggregation, filters and row cap";
  }
  if (wrapped) return "the widget's SQL inside the dashboard's aggregation, filters and row cap";
  if (params) return "the widget's SQL with the dashboard's parameters filled in";
  return "an earlier version of the widget's SQL, before it was last changed";
}
