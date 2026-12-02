"""Cliente da API interna do Social Hub.

Depois que o pipeline gera os textos de um post, o AutoPost entrega tudo ao Hub:
1. pede URLs assinadas (`POST /api/internal/uploads`);
2. sobe os arquivos direto para o R2/MinIO (`PUT` na URL assinada);
3. cria o conteúdo "Em aprovação" (`POST /api/internal/ingest`).
A aprovação pelo Telegram chama `POST /api/internal/approve`, que agenda as redes conectadas.

O contrato espelha apps/web/lib/services/schemas.ts. Mudou lá, mude aqui.
"""
from __future__ import annotations

import hashlib
import json
import mimetypes
from pathlib import Path
from typing import Any

import httpx

from .logging_setup import get_logger
from .schemas import ContentAnalysis, PlatformPost

log = get_logger("hub")

# Formatos do AutoPost → formatos do Hub (@hub/core CONTENT_FORMATS)
FORMATOS = {
    "reels": "reel", "feed": "post", "carrossel": "carousel", "foto": "post", "album": "carousel",
    "imagem": "post", "multi_imagem": "carousel", "video": "video", "shorts": "short", "fotos": "carousel",
}
REDES = {"youtube", "instagram", "facebook", "linkedin", "tiktok", "threads"}


class HubError(RuntimeError):
    pass


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _mime(path: Path) -> str:
    return mimetypes.guess_type(path.name)[0] or "application/octet-stream"


def caption_for(pp: PlatformPost) -> str:
    """Legenda escolhida + hashtags (o Hub publica exatamente este texto)."""
    if not pp.legendas:
        return ""
    texto = pp.legendas[min(pp.legenda_escolhida, len(pp.legendas) - 1)].texto.strip()
    tags = " ".join(h for h in pp.hashtags if h not in texto)
    return f"{texto}\n\n{tags}".strip() if tags else texto


def variant_payload(pp: PlatformPost) -> dict[str, Any] | None:
    if pp.rede not in REDES:
        return None
    fmt = FORMATOS.get(pp.formato)
    if fmt is None:
        return None
    fields: dict[str, Any] = {}
    if pp.colaboradores:
        fields["collaborators"] = pp.colaboradores
    if pp.localizacao and pp.localizacao.location_id:
        fields["locationId"] = pp.localizacao.location_id
    if pp.texto_alternativo:
        fields["altText"] = pp.texto_alternativo
    if pp.primeiro_comentario:
        fields["firstComment"] = pp.primeiro_comentario
    if pp.is_sponsored:
        fields["paidPartnership"] = True
    out: dict[str, Any] = {
        "network": pp.rede,
        "format": fmt,
        "title": pp.titulo[:200],
        "caption": caption_for(pp),
        "alternatives": [{"style": l.estilo, "text": l.texto} for l in pp.legendas],
        "fields": fields,
    }
    if pp.horario_sugerido:
        out["suggestedAt"] = pp.horario_sugerido.isoformat()
    return out


def title_for(a: ContentAnalysis) -> str:
    primeira = (a.briefing or "").strip().splitlines()[0] if (a.briefing or "").strip() else ""
    return (primeira or a.visao.tema_principal or a.post_id)[:200]


class HubClient:
    def __init__(self, base_url: str, token: str, http: httpx.Client | None = None, timeout: float = 60.0):
        self.base = base_url.rstrip("/")
        self.http = http or httpx.Client(timeout=timeout)
        self.headers = {"authorization": f"Bearer {token}", "content-type": "application/json"}

    def _post(self, path: str, body: dict) -> dict:
        r = self.http.post(f"{self.base}{path}", headers=self.headers, content=json.dumps(body, default=str))
        if r.status_code >= 400:
            raise HubError(f"Hub {path} respondeu {r.status_code}: {r.text[:300]}")
        return r.json()

    def push(self, a: ContentAnalysis, posts: list[PlatformPost], files: list[Path], *,
             telegram_chat_id: int | None = None, workspace_slug: str | None = None, source: str = "telegram") -> dict:
        """Entrega um post ao Hub. Idempotente: o mesmo post_id não cria conteúdo duplicado."""
        req: dict[str, Any] = {"files": [{"filename": f.name, "mime": _mime(f), "bytes": f.stat().st_size} for f in files]}
        if workspace_slug:
            req["workspaceSlug"] = workspace_slug
        if telegram_chat_id is not None:
            req["telegramChatId"] = telegram_chat_id
        up = self._post("/api/internal/uploads", req)

        media = []
        for f, u in zip(files, up["uploads"], strict=True):
            with f.open("rb") as fh:
                r = self.http.put(u["url"], content=fh, headers={"content-type": _mime(f)})
            if r.status_code >= 400:
                raise HubError(f"upload de {f.name} falhou: {r.status_code}")
            item: dict[str, Any] = {"storageKey": u["key"], "filename": f.name, "mime": _mime(f),
                                    "bytes": f.stat().st_size, "sha256": _sha256(f)}
            if a.video and a.tipo == "video":
                item.update(width=a.video.largura, height=a.video.altura, durationS=round(a.video.duracao_s, 3))
            media.append(item)

        variants = [v for v in (variant_payload(p) for p in posts) if v]
        analysis = {
            "tipo": a.tipo, "tema": a.tema_chave, "pilares": a.pilares, "riscos": a.riscos,
            "transcricao": (a.audio.transcricao if a.audio else "")[:20000],
            "descricao": a.visao.descricao, "gancho": a.visao.gancho_sugerido,
        }
        body = {
            "workspaceId": up["workspaceId"], "sourceRef": f"autopost:{a.post_id}", "title": title_for(a),
            "briefing": (a.briefing or "")[:5000], "source": source, "analysis": analysis,
            "media": media, "variants": variants,
        }
        res = self._post("/api/internal/ingest", body)
        log.info("entregue ao Hub", extra={"data": {"post_id": a.post_id, "content_id": res.get("contentId")}})
        return {"workspaceId": up["workspaceId"], "workspaceSlug": up.get("workspaceSlug"), **res}

    def approve(self, post_id: str, workspace_id: str, approved_by: str) -> dict:
        return self._post("/api/internal/approve", {"sourceRef": f"autopost:{post_id}", "workspaceId": workspace_id,
                                                    "approvedBy": approved_by})
