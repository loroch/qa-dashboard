import os
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
import yaml

# Resolve .env from project root (one level above /backend)
_ENV_FILE = Path(__file__).parent.parent.parent / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(_ENV_FILE),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        env_ignore_empty=True,
    )

    # Jira
    jira_base_url: str = Field(..., description="Jira instance base URL")
    jira_user_email: str = Field(..., description="Jira user email for API auth")
    jira_api_token: str = Field(..., description="Jira API token")
    jira_max_results: int = Field(100, description="Max results per Jira page")
    jira_request_timeout: int = Field(30, description="HTTP timeout in seconds")

    # Config
    field_mapping_path: str = Field("./config/field_mapping.yaml")

    # Cache
    cache_ttl_seconds: int = Field(300, description="Cache TTL: 5 minutes")
    background_refresh_hours: int = Field(5, description="Full refresh every N hours")

    # Database
    database_url: str = Field("sqlite+aiosqlite:///./data/qa_dashboard.db")

    # Server
    api_host: str = Field("0.0.0.0")
    api_port: int = Field(8000)
    log_level: str = Field("INFO")
    environment: str = Field("development")

    # CORS — "*" allows access from any machine on the office network
    cors_origins: str = Field("*")

    # Auth — webclient login credentials (override in .env)
    auth_admin_password: str = Field("Admin@2026")
    auth_qa_password: str = Field("Qa@2026")

    # Security
    secret_key: str = Field("change-me-in-production")

    # Export
    export_max_rows: int = Field(10000)

    # Claude / Anthropic
    anthropic_api_key: str = Field("", description="Anthropic API key for test case generation")

    # Figma
    figma_api_token: str = Field("", description="Figma personal access token for reading design context")

    # K-1 KONE Jira (separate instance)
    kone_jira_base_url: str = Field("https://kabatone-ops-it.atlassian.net")
    kone_jira_email: str = Field("loroc@kabatone.com")
    kone_jira_token: str = Field("")

    # Zoho Desk
    zoho_client_id: str = Field("", description="Zoho OAuth client ID")
    zoho_client_secret: str = Field("", description="Zoho OAuth client secret")
    zoho_refresh_token: str = Field("", description="Zoho OAuth refresh token")
    zoho_desk_portal: str = Field("cityshob", description="Zoho Desk portal name")
    zoho_accounts_url: str = Field("https://accounts.zoho.com")
    zoho_desk_base_url: str = Field("https://desk.zoho.com")

    # CI Portal (internal test-run results dashboard)
    ci_portal_url: str = Field("http://192.168.35.149:8081", description="CI Portal base URL")
    ci_portal_staging_suite_id: int = Field(5, description="Staging AS test suite ID in CI Portal")

    # Validation Portal — default test-environment profile (editable in the UI,
    # these only seed it). Keep real values in .env, never in code.
    validation_web_url: str = Field("https://staging.citylab.local")
    validation_web_user: str = Field("")
    validation_web_password: str = Field("")
    validation_db_server: str = Field("")
    validation_db_port: int = Field(1433)
    validation_db_name: str = Field("Vulcan")
    validation_db_user: str = Field("")
    validation_db_password: str = Field("")
    validation_es_url: str = Field("")
    validation_es_index: str = Field("cinsight-logs-*")
    validation_es_user: str = Field("")
    validation_es_password: str = Field("")
    validation_ssh_host: str = Field("")
    validation_ssh_user: str = Field("")
    validation_ssh_password: str = Field("")
    validation_figma_email: str = Field("")

    # Outgoing mail for Validation Portal reports
    smtp_host: str = Field("smtp.office365.com")
    smtp_port: int = Field(587)
    smtp_user: str = Field("")
    smtp_password: str = Field("")
    smtp_from: str = Field("")

    # NextGen QA Hub — defaults only; every value is editable in the hub's Settings tab.
    # Keep real secrets in .env, never in code.
    nextgen_env_url: str = Field("https://k1-ng-dev.lab.kabatone.app")
    nextgen_env_user: str = Field("")
    nextgen_env_password: str = Field("")
    nextgen_repo_path: str = Field("", description="Local clone of the K1-NG monorepo; cloned into data/ when empty")
    nextgen_repo_url: str = Field("https://gitlab.com/promad-cad-all/k1-nextgen/monorepo.git")
    nextgen_gitlab_token: str = Field("", description="GitLab token with read_repository, used only when no local clone exists")
    nextgen_jira_project: str = Field("K1NG")
    nextgen_poll_minutes: int = Field(15, description="Background refresh of the hub snapshot")
    slack_bot_token: str = Field("", description="Slack bot token (channels:history, channels:read, users:read)")
    nextgen_slack_channels: str = Field("*next-gen*,*nextgen*,*next_gen*,k1-ng*,k1ng*", description="Comma-separated names or patterns")
    xai_api_key: str = Field("", description="xAI (Grok) API key for the alternative-test advisor")
    xai_model: str = Field("grok-4")
    xai_base_url: str = Field("https://api.x.ai/v1")

    # Bug Validation tab (classic K1: web client + BFF on a release branch)
    classic_webclient_path: str = Field(r"C:\Users\Loroc\promad-cad-all\cityshob.frontend.webclient")
    classic_bff_path: str = Field(r"C:\Users\Loroc\promad-cad-all\cityshob.frontend.bff")
    classic_gitlab_token: str = Field("", description="GitLab token (read_repository) so the tool can git fetch on its own")
    classic_branch: str = Field("release-3.1.1", description="Default release branch to validate against")

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",")]

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


_settings: Settings | None = None
_field_mapping: dict | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings


def get_field_mapping() -> dict:
    global _field_mapping
    if _field_mapping is None:
        settings = get_settings()
        path = Path(settings.field_mapping_path)
        if not path.exists():
            # Try relative to project root
            path = Path(__file__).parent.parent.parent / settings.field_mapping_path
        with open(path, "r") as f:
            _field_mapping = yaml.safe_load(f)
    return _field_mapping


def reload_field_mapping() -> dict:
    """Force reload of field mapping config."""
    global _field_mapping
    _field_mapping = None
    return get_field_mapping()
