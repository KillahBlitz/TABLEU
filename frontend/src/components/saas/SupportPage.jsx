import React from "react";
import { Link } from "react-router-dom";
import { LifeBuoy, Mail, Phone } from "lucide-react";

export const SupportPanel = ({ full = false }) => (
  <section className="support-panel" aria-label="Contactar a soporte">
    <div>
      <LifeBuoy size={24} aria-hidden="true" />
      <h2>{full ? "Hablemos. Estamos para ayudarte." : "¿Necesitas ayuda con TABLEU?"}</h2>
      <p>Para problemas de acceso, pagos, suscripciones o solicitudes de reembolso, contacta a soporte.</p>
    </div>
    <div className="support-contacts">
      <a href="mailto:jmonroy@kinasisdev.com"><Mail size={18} /> jmonroy@kinasisdev.com</a>
      <a href="tel:+525627308641"><Phone size={18} /> 56 2730 8641</a>
    </div>
    {full ? <p className="saas-muted">Indica el correo de tu cuenta, el nombre del espacio y qué ocurrió. Si es un pago, incluye la fecha y el número de operación. No envíes contraseñas ni datos de tu tarjeta.</p>
      : <Link className="text-link" to="/soporte">Ver ayuda sobre pagos y espacios</Link>}
  </section>
);

export const SupportPage = () => (
  <div className="support-page">
    <span className="eyebrow">SOPORTE TABLEU</span>
    <h1>Cuenta con nosotros.</h1>
    <SupportPanel full />
    <section className="support-questions" aria-label="Ayuda sobre pagos y espacios">
      <article><h2>Ya pagué y mi espacio aún no aparece</h2><p>Ve a Mis espacios y selecciona Consultar estado. La confirmación puede tardar unos momentos. Si el cargo ya aparece en tu cuenta, no pagues otra vez. Contáctanos si sigue pendiente.</p></article>
      <article><h2>Quiero cancelar mi suscripción</h2><p>Desde Mis espacios, elige Cancelar renovación. Conservas el acceso hasta la fecha pagada. Si aparece Cancelación solicitada, todavía estamos deteniendo las próximas renovaciones; la pantalla se actualizará cuando termine. Cancelar no genera un reembolso.</p></article>
      <article><h2>Quiero volver a activar la renovación</h2><p>La reactivación requiere un nuevo pago. El plan mensual reinicia en $150 MXN, después $130, $110 y $100 desde el cuarto mes. El plan anual conserva su precio de $1,200 MXN. El nuevo periodo se suma al tiempo que ya tenías pagado.</p></article>
      <article><h2>Necesito solicitar un reembolso</h2><p>Solicítalo por correo o teléfono a soporte. Revisaremos tu caso y te indicaremos los siguientes pasos. Cancelar la renovación o eliminar el espacio no inicia una devolución automática ni confirma que un reembolso haya sido autorizado.</p></article>
      <article><h2>Quiero eliminar un espacio</h2><p>Se borran permanentemente sus tableros, tareas, mapas, archivos, invitaciones y ajustes. No hay papelera ni opción de recuperarlo, tampoco mediante soporte. También se solicita detener sus próximos cobros. Se conserva el registro de pagos para aclaraciones.</p></article>
    </section>
    <Link className="text-link" to="/">Volver a TABLEU</Link>
  </div>
);
