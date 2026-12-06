// The API provides the role for this particular workspace. Account roles do not
// grant administration in other people's spaces.
export const workspacePermissions = (user, workspace) => {
  const effectiveRole = workspace?.effectiveRole || "member";
  return {
    effectiveRole,
    isWorkspaceAdmin: ["owner", "admin"].includes(effectiveRole),
    canManageWorkspace: effectiveRole === "owner",
  };
};

export const workspaceAccessMessage = (reason) =>
  ({
    pending: "El espacio está esperando la confirmación de su primer pago.",
    suspended:
      "El acceso fue suspendido por la administración. Contacta al Owner para revisar el estado.",
    closed: "Este espacio fue dado de baja por la administración.",
    subscription:
      "No hay un periodo pagado o de cortesía vigente. El Owner puede revisar la suscripción.",
  })[reason] ||
  "Este espacio no está disponible para trabajar. Revisa su suscripción o contacta a la administración.";
