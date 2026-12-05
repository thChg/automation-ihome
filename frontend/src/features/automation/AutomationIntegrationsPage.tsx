import { useEffect, useState, type FormEvent } from "react";
import { automationApi, seoApi } from "../../api";
import type { Integration } from "../../api/automation.api";
import "./Automation.css";

export function AutomationIntegrationsPage() {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [wordPress, setWordPress] = useState({
    siteUrl: "",
    username: "",
    applicationPassword: "",
  });
  const [ai, setAi] = useState({
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-6-luna",
  });
  const [googleSpreadsheet, setGoogleSpreadsheet] = useState("");
  const [googleSheets, setGoogleSheets] = useState<Array<{ title?: string }>>(
    [],
  );
  const [gscSites, setGscSites] = useState<Array<{ siteUrl: string; permissionLevel: string }>>([]);
  const [selectedGscSite, setSelectedGscSite] = useState("");
  const [zalo, setZalo] = useState({ oaId: "", groupId: "", message: "" });
  const [activeConfig, setActiveConfig] = useState<
    "google" | "wordpress" | "ai" | "zalo" | null
  >(null);

  async function load() {
    try {
      setIntegrations((await automationApi.listIntegrations()).data);
      setError("");
    } catch {
      setError("Không thể tải danh sách integrations");
    }
  }

  useEffect(() => {
    let active = true;

    async function loadInitialIntegrations() {
      try {
        const response = await automationApi.listIntegrations();
        if (active) {
          setIntegrations(response.data);
          setError("");
        }
      } catch {
        if (active) setError("Không thể tải danh sách integrations");
      }
    }

    void loadInitialIntegrations();
    return () => {
      active = false;
    };
  }, []);

  async function saveWordPress(event: FormEvent) {
    event.preventDefault();
    try {
      await automationApi.saveWordPress(wordPress);
      setNotice("Đã lưu và kiểm tra WordPress");
      await load();
    } catch {
      setError("Không thể lưu WordPress");
    }
  }

  async function saveAi(event: FormEvent) {
    event.preventDefault();
    try {
      await automationApi.saveAi(ai);
      setNotice("Đã lưu cấu hình AI");
      await load();
    } catch {
      setError("Không thể lưu AI");
    }
  }

  async function saveZalo() {
    try {
      await automationApi.saveZalo({ oaId: zalo.oaId });
      setNotice("Đã lưu cấu hình Zalo OA");
      await load();
    } catch {
      setError("Không thể lưu cấu hình Zalo OA");
    }
  }

  async function connectGoogle() {
    try {
      const response = await automationApi.googleAuthorize();
      window.location.assign(response.data.url);
    } catch {
      setError("Không thể khởi tạo Google OAuth");
    }
  }

  async function listSheets() {
    try {
      setGoogleSheets(
        (await automationApi.googleSheets(googleSpreadsheet)).data,
      );
    } catch {
      setError(
        "Không thể đọc sheets. Kiểm tra kết nối Google và quyền truy cập spreadsheet.",
      );
    }
  }

  async function loadGscSites() {
    try {
      const response = await seoApi.listGscSites();
      setGscSites(response.data.sites);
      if (!selectedGscSite && response.data.sites.length > 0) {
        setSelectedGscSite(response.data.sites[0].siteUrl);
      }
      setError("");
    } catch {
      setError(
        "Không thể tải Search Console Properties. Hãy bấm Kết nối lại Google để cấp quyền Search Console.",
      );
    }
  }

  async function saveGscProperty() {
    if (!selectedGscSite) return;
    try {
      await seoApi.saveGscProperty(selectedGscSite);
      setNotice(`Đã lưu GSC Property: ${selectedGscSite}`);
      await load();
    } catch {
      setError("Không thể lưu GSC Property");
    }
  }

  const googleIntegration = integrations.find((item) => item.integrationType === "GOOGLE");
  const googleScopes = Array.isArray(googleIntegration?.config?.scopes)
    ? (googleIntegration.config.scopes as string[])
    : [];
  const hasGscScope = googleScopes.includes("webmasters.readonly");
  const savedGscSiteUrl =
    typeof googleIntegration?.config?.gscSiteUrl === "string"
      ? googleIntegration.config.gscSiteUrl
      : "";

  async function refreshZalo() {
    try {
      await automationApi.zaloRefresh();
      setNotice("Đã làm mới Zalo access token");
      await load();
    } catch {
      setError("Zalo refresh token chưa khả dụng hoặc đã hết hiệu lực");
    }
  }

  async function testZalo() {
    try {
      const response = await automationApi.zaloTestSend(
        zalo.groupId,
        zalo.message,
      );
      setNotice(
        `Zalo đã nhận tin nhắn. message_id: ${response.data.messageId || "không có"}; delivery chưa được xác nhận.`,
      );
    } catch {
      setError("Không thể gửi tin nhắn Zalo test");
    }
  }

  return (
    <section className="automation-page">
      <header className="automation-heading">
        <div>
          <p className="eyebrow">Automation Platform</p>
          <h1>Configuration</h1>
        </div>
      </header>
      {error && (
        <p className="automation-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="automation-success" role="status">
          {notice}
        </p>
      )}

      <div className="configuration-list">
        <button
          type="button"
          className="configuration-item"
          onClick={() => setActiveConfig("google")}
        >
          <div>
            <strong>Google Sheets</strong>
            <p>
              {integrations.find((item) => item.integrationType === "GOOGLE")
                ?.status || "DISCONNECTED"}{" "}
              · Kết nối OAuth và thiết lập spreadsheet
            </p>
          </div>
          <span>Configure</span>
        </button>
        <button
          type="button"
          className="configuration-item"
          onClick={() => setActiveConfig("wordpress")}
        >
          <div>
            <strong>WordPress</strong>
            <p>
              {integrations.find((item) => item.integrationType === "WORDPRESS")
                ?.status || "DISCONNECTED"}{" "}
              · Site URL và Application Password
            </p>
          </div>
          <span>Configure</span>
        </button>
        <button
          type="button"
          className="configuration-item"
          onClick={() => setActiveConfig("ai")}
        >
          <div>
            <strong>AI Provider</strong>
            <p>
              {integrations.find((item) => item.integrationType === "AI")
                ?.status || "DISCONNECTED"}{" "}
              · API base URL và model
            </p>
          </div>
          <span>Configure</span>
        </button>
        <button
          type="button"
          className="configuration-item"
          onClick={() => setActiveConfig("zalo")}
        >
          <div>
            <strong>Zalo Official Account</strong>
            <p>
              {integrations.find((item) => item.integrationType === "ZALO")
                ?.status || "DISCONNECTED"}{" "}
              · OA, token và test gửi tin nhắn
            </p>
          </div>
          <span>Configure</span>
        </button>
      </div>

      {activeConfig && (
        <div
          className="job-modal-backdrop"
          role="presentation"
          onMouseDown={() => setActiveConfig(null)}
        >
          <section
            className="job-modal configuration-modal"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <p className="eyebrow">Configuration</p>
                <h2>
                  {activeConfig === "google"
                    ? "Google Sheets"
                    : activeConfig === "wordpress"
                      ? "WordPress"
                      : activeConfig === "ai"
                        ? "AI Provider"
                        : "Zalo Official Account"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveConfig(null)}
                aria-label="Đóng"
              >
                ×
              </button>
            </header>

            {activeConfig === "google" && (
              <div className="configuration-form">
                <p>Kết nối OAuth cho Google Sheets và Google Search Console.</p>
                {googleIntegration?.connected && !hasGscScope && (
                  <p className="automation-error" role="status">
                    Kết nối Google hiện tại chưa có quyền Search Console (webmasters.readonly). Hãy bấm Kết nối lại Google bên dưới.
                  </p>
                )}
                <button type="button" onClick={connectGoogle}>
                  {googleIntegration?.connected ? "Kết nối lại Google" : "Connect Google"}
                </button>

                <hr />
                <h3>Google Search Console Property</h3>
                {savedGscSiteUrl && (
                  <p>
                    Property đang dùng: <strong>{savedGscSiteUrl}</strong>
                  </p>
                )}
                <button type="button" onClick={() => void loadGscSites()}>
                  Tải danh sách Search Console Properties
                </button>
                <label>
                  Chọn GSC Property
                  <select
                    value={selectedGscSite || savedGscSiteUrl}
                    onChange={(event) => setSelectedGscSite(event.target.value)}
                  >
                    <option value="">-- Chọn hoặc nhập property --</option>
                    {gscSites.map((site) => (
                      <option key={site.siteUrl} value={site.siteUrl}>
                        {site.siteUrl} ({site.permissionLevel})
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => void saveGscProperty()}
                  disabled={!selectedGscSite}
                >
                  Lưu GSC Property
                </button>

                <hr />
                <h3>Google Sheets</h3>
                <label>
                  Spreadsheet ID
                  <input
                    value={googleSpreadsheet}
                    onChange={(event) =>
                      setGoogleSpreadsheet(event.target.value)
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void listSheets()}
                  disabled={!googleSpreadsheet}
                >
                  Liệt kê sheets
                </button>
                {googleSheets.map((sheet) => (
                  <p key={sheet.title}>{sheet.title}</p>
                ))}
              </div>
            )}

            {activeConfig === "wordpress" && (
              <form className="configuration-form" onSubmit={saveWordPress}>
                <label>
                  Site URL
                  <input
                    required
                    value={wordPress.siteUrl}
                    onChange={(event) =>
                      setWordPress({
                        ...wordPress,
                        siteUrl: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Username
                  <input
                    required
                    value={wordPress.username}
                    onChange={(event) =>
                      setWordPress({
                        ...wordPress,
                        username: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Application password
                  <input
                    required
                    type="password"
                    value={wordPress.applicationPassword}
                    onChange={(event) =>
                      setWordPress({
                        ...wordPress,
                        applicationPassword: event.target.value,
                      })
                    }
                  />
                </label>
                <button type="submit">Test và lưu</button>
              </form>
            )}

            {activeConfig === "ai" && (
              <form className="configuration-form" onSubmit={saveAi}>
                <label>
                  API base URL
                  <input
                    type="url"
                    required
                    value={ai.baseUrl}
                    onChange={(event) =>
                      setAi({ ...ai, baseUrl: event.target.value })
                    }
                  />
                </label>
                <label>
                  Model
                  <input
                    required
                    value={ai.model}
                    onChange={(event) =>
                      setAi({ ...ai, model: event.target.value })
                    }
                  />
                </label>
                <p>The API key is configured as a Worker secret.</p>
                <button type="submit">Lưu cấu hình AI</button>
              </form>
            )}

            {activeConfig === "zalo" && (
              <div className="configuration-form">
                <label>
                  OA ID
                  <input
                    value={zalo.oaId}
                    onChange={(event) =>
                      setZalo({ ...zalo, oaId: event.target.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void saveZalo()}
                >
                  Lưu OA
                </button>
                <button type="button" onClick={() => void refreshZalo()}>
                  Refresh token
                </button>
                <label>
                  GMF group_id
                  <input
                    value={zalo.groupId}
                    onChange={(event) =>
                      setZalo({ ...zalo, groupId: event.target.value })
                    }
                  />
                </label>
                <label>
                  Test message
                  <input
                    value={zalo.message}
                    onChange={(event) =>
                      setZalo({ ...zalo, message: event.target.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={!zalo.groupId || !zalo.message}
                  onClick={() => void testZalo()}
                >
                  Gửi test
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
