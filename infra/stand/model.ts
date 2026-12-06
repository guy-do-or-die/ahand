/**
 * Which model the stand's mod reads answers with: the stand-in by default, the real one through
 * the gateway with STAND_MODEL=aci (STAND_MODEL_ID, else the mod's default). `mod.ts up` writes it
 * into the slot's mod.json, so a mod left running in the other mode is known as such and not reused.
 */
export interface StandModel {
  model: "stub" | "aci";
  /** The real model's id when STAND_MODEL_ID names one; unset, the mod's default. */
  modelId?: string;
}

export function standModel(env: Record<string, string | undefined> = process.env): StandModel {
  if (env.STAND_MODEL !== "aci") return { model: "stub" };
  return { model: "aci", ...(env.STAND_MODEL_ID ? { modelId: env.STAND_MODEL_ID } : {}) };
}

/** Whether a mod.json record (older ones carry no model) runs the model asked for. */
export const sameModel = (running: Partial<StandModel>, wanted: StandModel): boolean =>
  running.model === wanted.model && (wanted.model === "stub" || running.modelId === wanted.modelId);

/** A record's model in words, for an error. */
export const modelName = (m: Partial<StandModel>): string =>
  m.model === "aci" ? `the real model${m.modelId ? ` ${m.modelId}` : ""}` : m.model === "stub" ? "the stand-in model" : "an unrecorded model";
