from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Neon pooled connection string (…-pooler…/neondb?sslmode=require). Empty until set up.
    database_url: str = ""

    # Auth. APP_PASSWORD_HASH comes from `python -m scripts.hash_password`.
    app_password_hash: str = ""
    session_secret: str = ""
    people: str = "Sumedh,Yogeeta"
    # Claude, for sorting items into category / subcategory / room.
    anthropic_api_key: str = ""
    categorize_model: str = "claude-haiku-5-5"
    # Claude's take on a comparison: judgment over specs and notes, so the bigger model.
    take_model: str = "claude-opus-5-5"

    # Optional: ScraperAPI key, used only when a store blocks our direct fetch.
    scraper_api_key: str = ""

    # Set false only for local dev over plain http.
    cookie_secure: bool = True

    @property
    def people_list(self) -> list[str]:
        return [p.strip() for p in self.people.split(",") if p.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
