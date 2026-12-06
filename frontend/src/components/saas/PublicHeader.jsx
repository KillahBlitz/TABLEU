import React from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { Brand } from "../common/Brand";
import { ArrowUpRight } from "lucide-react";
export const PublicHeader = () => {
  const { user, isSuperAdmin } = useAuth();
  return (
    <header className="public-header">
      <Brand />
      <nav aria-label="Navegación principal">
        <Link className="public-login" to="/soporte">Soporte</Link>
        <Link className="public-login" to={isSuperAdmin ? "/plataforma" : user ? "/kanban" : "/login"}>
          {user ? "Entrar a TABLEU" : "Iniciar sesión"}
        </Link>
        <Link className="btn btn-primary btn-sm" to={isSuperAdmin ? "/plataforma?crear=1" : "/adquirir"}>
          {isSuperAdmin ? "Crear espacio gratuito" : "Adquirir un espacio"} <ArrowUpRight size={16} />
        </Link>
      </nav>
    </header>
  );
};
export const PublicFooter = () => (
  <footer className="public-footer">
    <Brand compact />
    <p>El espacio donde las ideas se convierten en trabajo terminado.</p>
    <span>TABLEU · Kinasis</span>
    <Link to="/soporte">Contactar a soporte</Link>
  </footer>
);
