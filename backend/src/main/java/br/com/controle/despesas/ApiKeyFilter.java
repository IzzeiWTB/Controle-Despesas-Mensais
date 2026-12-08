package br.com.controle.despesas;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

@Component
public class ApiKeyFilter extends OncePerRequestFilter {
    @Value("${APP_API_KEY:}")
    private String configuredApiKey = "";

    @Value("${muse.api.key:${MUSE_API_KEY:}}")
    private String configuredMuseKey = "";

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        String uri = request.getRequestURI();
        if (uri == null || !uri.startsWith("/api/")) {
            filterChain.doFilter(request, response);
            return;
        }
        response.setHeader("Cache-Control", "no-store");
        if ("OPTIONS".equals(request.getMethod())) {
            filterChain.doFilter(request, response);
            return;
        }
        if (uri.equals("/api/mcp") || uri.startsWith("/api/mcp/")) {
            autenticarMuse(request, response, filterChain);
            return;
        }
        if (configuredApiKey == null || configuredApiKey.isBlank()) {
            allowErrorFromApp(request, response);
            response.sendError(HttpServletResponse.SC_SERVICE_UNAVAILABLE, "Configure APP_API_KEY no servidor");
            return;
        }
        String provided = request.getHeader("X-API-Key");
        if (provided != null && MessageDigest.isEqual(configuredApiKey.getBytes(StandardCharsets.UTF_8),
                provided.getBytes(StandardCharsets.UTF_8))) {
            filterChain.doFilter(request, response);
            return;
        }
        allowErrorFromApp(request, response);
        response.sendError(HttpServletResponse.SC_UNAUTHORIZED, "Chave invalida");
    }

    private void autenticarMuse(HttpServletRequest request, HttpServletResponse response,
                                  FilterChain filterChain) throws ServletException, IOException {
        if (configuredMuseKey == null || configuredMuseKey.isBlank()) {
            allowErrorFromApp(request, response);
            response.sendError(HttpServletResponse.SC_SERVICE_UNAVAILABLE, "Configure MUSE_API_KEY no servidor");
            return;
        }
        String provided = extrairTokenMuse(request);
        if (provided != null && !provided.isBlank() && MessageDigest.isEqual(
                configuredMuseKey.getBytes(StandardCharsets.UTF_8),
                provided.getBytes(StandardCharsets.UTF_8))) {
            filterChain.doFilter(request, response);
            return;
        }
        allowErrorFromApp(request, response);
        response.setHeader("WWW-Authenticate", "Bearer realm=\"clareza-mcp\"");
        response.sendError(HttpServletResponse.SC_UNAUTHORIZED, "Chave Muse invalida");
    }

    private static String extrairTokenMuse(HttpServletRequest request) {
        String auth = request.getHeader("Authorization");
        if (auth != null && auth.length() > 7 && auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
            String token = auth.substring(7).trim();
            if (!token.isEmpty()) return token;
        }
        String headerKey = request.getHeader("X-API-Key");
        return headerKey != null && !headerKey.isBlank() ? headerKey.trim() : null;
    }

    // Match the controllers' public-origin policy even when auth stops before MVC.
    // No credentials/cookies are allowed; the API key remains mandatory.
    private void allowErrorFromApp(HttpServletRequest request, HttpServletResponse response) {
        if (request.getHeader("Origin") != null) response.setHeader("Access-Control-Allow-Origin", "*");
    }
}
