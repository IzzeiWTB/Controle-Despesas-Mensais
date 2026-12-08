package br.com.controle.despesas;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;

class ApiKeyFilterTest {
    @Test void unconfiguredKeyMustNeverAllowFinancialData() throws Exception {
        var filter = new ApiKeyFilter();
        ReflectionTestUtils.setField(filter, "configuredApiKey", "");
        var request = new MockHttpServletRequest("GET", "/api/movimentacoes");
        request.addHeader("Origin", "https://localhost");
        var response = new MockHttpServletResponse();
        var reachedController = new AtomicBoolean(false);
        filter.doFilter(request, response, (req, res) -> reachedController.set(true));
        assertEquals(503, response.getStatus());
        assertEquals("*", response.getHeader("Access-Control-Allow-Origin"));
        assertEquals("no-store", response.getHeader("Cache-Control"));
        assertFalse(reachedController.get());
    }

    @Test void unconfiguredMuseKeyMustRejectMcpEvenWhenAppKeyIsSet() throws Exception {
        var filter = new ApiKeyFilter();
        ReflectionTestUtils.setField(filter, "configuredApiKey", "app-secret");
        ReflectionTestUtils.setField(filter, "configuredMuseKey", "");
        var request = new MockHttpServletRequest("POST", "/api/mcp");
        request.addHeader("Origin", "https://localhost");
        var response = new MockHttpServletResponse();
        var reachedController = new AtomicBoolean(false);
        filter.doFilter(request, response, (req, res) -> reachedController.set(true));
        assertEquals(503, response.getStatus());
        assertEquals("*", response.getHeader("Access-Control-Allow-Origin"));
        assertEquals("no-store", response.getHeader("Cache-Control"));
        assertFalse(reachedController.get());
    }

    @Test void mcpRejectsMissingWrongOrAppKeyWithBearerChallenge() throws Exception {
        var filter = new ApiKeyFilter();
        ReflectionTestUtils.setField(filter, "configuredApiKey", "app-secret");
        ReflectionTestUtils.setField(filter, "configuredMuseKey", "muse-secret");

        for (String[] header : new String[][]{
                {null, null},
                {"Authorization", "Bearer wrong"},
                {"Authorization", "Bearer app-secret"},
                {"X-API-Key", "app-secret"}
        }) {
            var request = new MockHttpServletRequest("POST", "/api/mcp");
            if (header[0] != null) request.addHeader(header[0], header[1]);
            var response = new MockHttpServletResponse();
            var reached = new AtomicBoolean(false);
            filter.doFilter(request, response, (req, res) -> reached.set(true));
            assertEquals(401, response.getStatus());
            assertEquals("Bearer realm=\"clareza-mcp\"", response.getHeader("WWW-Authenticate"));
            assertEquals("no-store", response.getHeader("Cache-Control"));
            assertFalse(reached.get());
        }
    }

    @Test void mcpAcceptsBearerAndApiKeyHeaderWithMuseKey() throws Exception {
        var filter = new ApiKeyFilter();
        ReflectionTestUtils.setField(filter, "configuredApiKey", "app-secret");
        ReflectionTestUtils.setField(filter, "configuredMuseKey", "muse-secret");

        for (String[] header : new String[][]{
                {"POST", "/api/mcp", "Authorization", "Bearer muse-secret"},
                {"POST", "/api/mcp/", "Authorization", "bearer  muse-secret "},
                {"POST", "/api/mcp", "X-API-Key", "muse-secret"}
        }) {
            var request = new MockHttpServletRequest(header[0], header[1]);
            request.addHeader(header[2], header[3]);
            var response = new MockHttpServletResponse();
            var reached = new AtomicBoolean(false);
            filter.doFilter(request, response, (req, res) -> reached.set(true));
            assertEquals(200, response.getStatus());
            assertTrue(reached.get());
        }
    }

    @Test void financialApiRejectsMuseKey() throws Exception {
        var filter = new ApiKeyFilter();
        ReflectionTestUtils.setField(filter, "configuredApiKey", "app-secret");
        ReflectionTestUtils.setField(filter, "configuredMuseKey", "muse-secret");

        var req1 = new MockHttpServletRequest("GET", "/api/movimentacoes");
        req1.addHeader("X-API-Key", "muse-secret");
        var res1 = new MockHttpServletResponse();
        var reached1 = new AtomicBoolean(false);
        filter.doFilter(req1, res1, (req, res) -> reached1.set(true));
        assertEquals(401, res1.getStatus());
        assertFalse(reached1.get());

        var req2 = new MockHttpServletRequest("GET", "/api/muse/status");
        req2.addHeader("Authorization", "Bearer app-secret");
        var res2 = new MockHttpServletResponse();
        var reached2 = new AtomicBoolean(false);
        filter.doFilter(req2, res2, (req, res) -> reached2.set(true));
        assertEquals(401, res2.getStatus());
        assertFalse(reached2.get());
    }
}
