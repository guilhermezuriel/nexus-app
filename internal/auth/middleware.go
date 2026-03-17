package auth

import (
	"net/http"
)

// CORSMiddleware adiciona os headers CORS necessários em todas as respostas.
//
// Em desenvolvimento (allowedOrigin == "*") aceita qualquer origem.
// Em produção, configure ALLOWED_ORIGIN com o domínio do frontend.
func CORSMiddleware(allowedOrigin string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if allowedOrigin == "*" {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			} else {
				w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
				// Necessário para credenciais quando a origem é explícita.
				w.Header().Set("Vary", "Origin")
			}
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

			// Responde ao preflight OPTIONS sem chegar ao handler.
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}
