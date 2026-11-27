export type ChildSessionModel = { readonly id: string; readonly providerID: string; readonly variant?: string };

export function childSessionModel(
  sessionInfo: { readonly model?: ChildSessionModel } | undefined,
): ChildSessionModel | undefined {
  return sessionInfo?.model;
}

export function reviewedByLine(model: ChildSessionModel | undefined): string {
  return model === undefined
    ? "Reviewed by the host default model, which is not recorded, in a read-only session."
    : `Reviewed by ${model.providerID}/${model.id} in a read-only session.`;
}
