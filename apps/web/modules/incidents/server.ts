import "server-only";

import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/modules/auth/server";
import { readActiveSiteChoices } from "@/modules/timekeeping/site-choices";
import { readIncidentPage } from "./repository";
import type { IncidentWorkspaceResult } from "./types";

export async function getAgentIncidentWorkspace(): Promise<IncidentWorkspaceResult> {
  const profile = await requireProfile("agent");
  try {
    const client = await createClient();
    const [choices, page] = await Promise.all([
      readActiveSiteChoices(client, profile.id),
      readIncidentPage(client, null),
    ]);
    return { success: true, choices, page };
  } catch {
    return {
      success: false,
      message: {
        fr: "Impossible de charger vos incidents. Actualisez la page pour réessayer.",
        en: "Unable to load your incidents. Reload the page to try again.",
      },
    };
  }
}
