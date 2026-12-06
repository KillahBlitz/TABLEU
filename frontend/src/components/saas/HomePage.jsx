import React from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Kanban,
  CalendarRange,
  Network,
  ChartNoAxesCombined,
  UsersRound,
  Check,
  Circle,
  Palette,
  Wrench,
  Megaphone,
  Lightbulb,
} from "lucide-react";
import { PublicFooter } from "./PublicHeader";

const features = [
  [
    Kanban,
    "Todo el trabajo, a la vista.",
    "Un tablero Kanban para ver qué falta, qué está en marcha y qué ya quedó listo.",
  ],
  [
    CalendarRange,
    "Un ritmo para tu equipo.",
    "Planea sprints, ordena el backlog y agrupa el trabajo en épicas.",
  ],
  [
    Network,
    "Las ideas también tienen lugar.",
    "Conecta procesos y dibuja mapas visuales con tu equipo en tiempo real.",
  ],
  [
    ChartNoAxesCombined,
    "Decisiones con contexto.",
    "Consulta métricas, estimaciones y horas para entender cómo avanza el trabajo.",
  ],
];
const contexts = [
  [Palette, "Diseño y producto"],
  [Megaphone, "Agencias y marketing"],
  [Wrench, "Operación y servicios"],
  [Lightbulb, "Proyectos internos"],
];

export const PlanDetails = ({ annual = false }) => (
  <>
    <div className="plan-price">
      <strong>{annual ? "$1,200" : "$150"}</strong>
      <span>MXN / {annual ? "año" : "primer mes"}</span>
    </div>
    {annual ? (
      <p>
        Un pago anual de $1,200 MXN por espacio. El precio de renovación anual
        es el mismo.
      </p>
    ) : (
      <div className="price-steps" aria-label="Precio mensual por espacio">
        {[
          [1, 150],
          [2, 130],
          [3, 110],
          ["4+", 100],
        ].map(([month, price]) => (
          <div key={month}>
            <span>Mes {month}</span>
            <strong>${price}</strong>
          </div>
        ))}
      </div>
    )}
    <ul className="plan-features">
      <li>
        <Check size={16} /> Un espacio con su tablero y equipo
      </li>
      <li>
        <Check size={16} /> Miembros invitados sin costo adicional
      </li>
      <li>
        <Check size={16} /> Kanban, sprints, mapas y métricas
      </li>
    </ul>
  </>
);

export const HomePage = () => (
  <div className="saas-home">
    <section className="saas-hero">
      <div className="hero-copy">
        <div className="eyebrow">
          <span className="status-dot" /> PARA EQUIPOS QUE HACEN QUE PASE
        </div>
        <h1>
          Un espacio para que
          <br />
          <em>el trabajo avance.</em>
        </h1>
        <p>
          De la primera idea a la última tarea. Organiza el trabajo, comparte el
          contexto y encuentra el ritmo de tu equipo con TABLEU.
        </p>
        <div className="hero-actions">
          <Link to="/adquirir" className="btn btn-primary">
            Adquirir un espacio <ArrowUpRight size={18} />
          </Link>
          <a href="#como-funciona" className="text-link">
            Conoce TABLEU <ArrowRight size={16} />
          </a>
        </div>
        <div className="hero-note">
          <UsersRound size={17} /> Paga por el espacio. Invita a tu equipo sin
          costo adicional.
        </div>
      </div>
      <div
        className="board-preview"
        aria-label="Ejemplo de un tablero de trabajo"
      >
        <div className="preview-heading">
          <span>
            <span className="status-dot" /> Lanzamiento de marca
          </span>
          <span className="preview-label">Vista de ejemplo</span>
        </div>
        <div className="preview-top">
          <strong>Las ideas toman forma.</strong>
          <span className="preview-avatar">AM</span>
          <span className="preview-avatar mint">JL</span>
          <span className="preview-avatar gold">RS</span>
        </div>
        <div className="preview-board">
          <div className="preview-column">
            <h3>
              <Circle size={9} /> Por hacer <span>2</span>
            </h3>
            <div className="preview-task">
              <small className="task-tag">ESTRATEGIA</small>
              <strong>Definir el mensaje de la campaña</strong>
              <span>
                <span className="mini-avatar">AM</span> Prioridad alta
              </span>
            </div>
            <div className="preview-task subdued">
              <strong>Preparar calendario editorial</strong>
              <span>Una idea, un siguiente paso</span>
            </div>
          </div>
          <div className="preview-column">
            <h3>
              <Circle size={9} /> En curso <span>1</span>
            </h3>
            <div className="preview-task highlighted">
              <small className="task-tag mint">DISEÑO</small>
              <strong>Dar vida a la identidad visual</strong>
              <div className="task-progress">
                <i />
              </div>
              <span>
                <span className="mini-avatar mint">JL</span> 3 de 5 tareas
              </span>
            </div>
          </div>
          <div className="preview-column">
            <h3>
              <Circle size={9} /> Listo <span>1</span>
            </h3>
            <div className="preview-task completed">
              <Check size={17} />
              <strong>Reunir referencias del equipo</strong>
              <span>Una cosa menos, un paso más.</span>
            </div>
          </div>
        </div>
        <div className="preview-footer">
          <span className="live-indicator" /> Un lugar compartido para el
          siguiente paso.
        </div>
      </div>
    </section>
    <section className="saas-section" id="como-funciona">
      <div className="section-heading">
        <div>
          <span className="eyebrow">MENOS CONTEXTO PERDIDO</span>
          <h2>
            De “¿cómo vamos?”
            <br />a saber qué sigue.
          </h2>
        </div>
        <p>
          Elige un flujo continuo con Kanban o planea por sprints. TABLEU
          mantiene tareas, responsables y avances en el mismo espacio.
        </p>
      </div>
      <div className="feature-grid">
        {features.map(([Icon, title, description], index) => (
          <article className="feature-card" key={title}>
            <span className="feature-number">0{index + 1}</span>
            <Icon size={27} />
            <h3>{title}</h3>
            <p>{description}</p>
          </article>
        ))}
      </div>
    </section>
    <section className="saas-section contexts-section">
      <div>
        <span className="eyebrow">TU EQUIPO, TU FORMA DE TRABAJAR</span>
        <h2>
          No hace falta escribir código
          <br />
          para trabajar mejor juntos.
        </h2>
        <p>
          Desde una campaña hasta una operación diaria. Cada espacio tiene su
          equipo, permisos y prioridades.
        </p>
      </div>
      <div className="context-grid">
        {contexts.map(([Icon, title]) => (
          <div key={title}>
            <Icon size={22} />
            <span>{title}</span>
            <ArrowUpRight size={15} />
          </div>
        ))}
      </div>
    </section>
    <section className="saas-section" id="planes">
      <div className="section-heading">
        <div>
          <span className="eyebrow">UN ESPACIO. TODO TU EQUIPO.</span>
          <h2>Un precio que puedes planear.</h2>
        </div>
        <p>
          Elige mensual y paga menos con cada renovación hasta llegar a $100, o
          contrata un año completo.
        </p>
      </div>
      <div className="public-plans">
        <article className="plan-card">
          <div className="plan-top">
            <h3>Mensual</h3>
            <span className="subtle-badge">Baja hasta $100 / mes</span>
          </div>
          <PlanDetails />
          <Link className="btn btn-primary" to="/adquirir?plan=monthly">
            Elegir mensual <ArrowRight size={16} />
          </Link>
        </article>
        <article className="plan-card">
          <div className="plan-top">
            <h3>Anual</h3>
            <span className="subtle-badge">12 meses, un pago</span>
          </div>
          <PlanDetails annual />
          <Link className="btn btn-secondary" to="/adquirir?plan=annual">
            Elegir anual <ArrowRight size={16} />
          </Link>
        </article>
      </div>
      <p className="pricing-note">
        Precios en pesos mexicanos por espacio. La suscripción se renueva
        automáticamente; puedes cancelar la siguiente renovación desde tu
        cuenta. Si ya tienes una invitación,{" "}
        <Link to="/login?mode=join">unirte al equipo es gratis</Link>.
      </p>
    </section>
    <PublicFooter />
  </div>
);
