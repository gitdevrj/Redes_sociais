"""Integração AutoPost → Social Hub com transporte HTTP simulado (nada sai da máquina)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest

from src.hub_client import HubClient, HubError, caption_for, variant_payload
from src.schemas import Confianca, LegendaVariacao, PlatformPost
from tests.conftest import analysis, make_image


def pp(rede="instagram", formato="feed", **kw) -> PlatformPost:
    data = dict(post_id="p1", rede=rede, formato=formato, modo_ia="claude", titulo="",
                legendas=[LegendaVariacao(estilo="informativa", texto="Margem é decisão."),
                          LegendaVariacao(estilo="storytelling", texto="Um cliente me disse...")],
                hashtags=["#financas", "#margem"], horario_sugerido=datetime(2030, 1, 10, 12, tzinfo=timezone.utc),
                confianca=Confianca(nota=80, justificativa="ok"), gerado_em=datetime.now(timezone.utc))
    data.update(kw)
    return PlatformPost(**data)


def test_caption_usa_legenda_escolhida_e_hashtags():
    assert caption_for(pp(legenda_escolhida=1)) == "Um cliente me disse...\n\n#financas #margem"


def test_formatos_sao_traduzidos_para_o_hub():
    assert variant_payload(pp(rede="youtube", formato="shorts"))["format"] == "short"
    assert variant_payload(pp(formato="carrossel"))["format"] == "carousel"
    assert variant_payload(pp(formato="desconhecido")) is None


class FakeHub:
    def __init__(self):
        self.calls: list[tuple[str, str, dict | bytes]] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        if req.method == "PUT":
            self.calls.append(("PUT", str(req.url), req.content))
            return httpx.Response(200)
        body = json.loads(req.content)
        self.calls.append(("POST", req.url.path, body))
        assert req.headers["authorization"] == "Bearer segredo"
        if req.url.path == "/api/internal/uploads":
            return httpx.Response(200, json={"workspaceId": "ws-1", "workspaceSlug": "roberto-junior", "uploads": [
                {"filename": f["filename"], "key": f"ws-1/2026/12/{f['filename']}", "url": f"http://s3/{f['filename']}"} for f in body["files"]]})
        if req.url.path == "/api/internal/ingest":
            return httpx.Response(201, json={"contentId": "c-1", "created": True})
        if req.url.path == "/api/internal/approve":
            return httpx.Response(200, json={"scheduled": [{"network": "instagram"}], "skipped": []})
        return httpx.Response(404)


def test_push_sobe_arquivos_e_cria_conteudo(tmp_path: Path):
    img = make_image(tmp_path / "a.jpg")
    fake = FakeHub()
    hub = HubClient("http://hub", "segredo", http=httpx.Client(transport=httpx.MockTransport(fake.handler)))
    res = hub.push(analysis(briefing="Margem de contribuição\nmais texto"), [pp()], [img], telegram_chat_id=111)

    assert res == {"workspaceId": "ws-1", "workspaceSlug": "roberto-junior", "contentId": "c-1", "created": True}
    up = fake.calls[0][2]
    assert up["telegramChatId"] == 111 and up["files"][0]["mime"] == "image/jpeg"
    assert fake.calls[1][0] == "PUT" and fake.calls[1][2] == img.read_bytes()
    ingest = fake.calls[2][2]
    assert ingest["sourceRef"] == "autopost:p1"
    assert ingest["title"] == "Margem de contribuição"
    assert len(ingest["media"][0]["sha256"]) == 64
    assert ingest["variants"][0]["network"] == "instagram"
    assert ingest["variants"][0]["suggestedAt"].startswith("2030-01-10T12:00:00")


def test_erro_do_hub_vira_hub_error(tmp_path: Path):
    hub = HubClient("http://hub", "segredo", http=httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(401, json={"error": "unauthorized"}))))
    with pytest.raises(HubError, match="401"):
        hub.push(analysis(), [pp()], [make_image(tmp_path / "a.jpg")])


def test_aprovacao_envia_source_ref():
    fake = FakeHub()
    hub = HubClient("http://hub", "segredo", http=httpx.Client(transport=httpx.MockTransport(fake.handler)))
    assert hub.approve("p1", "ws-1", "telegram:111")["scheduled"][0]["network"] == "instagram"
    assert fake.calls[0][2] == {"sourceRef": "autopost:p1", "workspaceId": "ws-1", "approvedBy": "telegram:111"}


def test_pipeline_entrega_ao_hub_e_grava_hub_json(settings, db, tmp_path):
    from src.pipeline import Pipeline
    from src.review_queue.db import Post

    fake = FakeHub()
    hub = HubClient("http://hub", "segredo", http=httpx.Client(transport=httpx.MockTransport(fake.handler)))
    pipe = Pipeline(settings, db, notifier=type("N", (), {"send": lambda *a, **k: None})(), hub=hub)
    make_image(settings.processing / "p1" / "a.jpg")
    db.add_post(Post(id="p1", tipo="image", arquivos_json=json.dumps(["a.jpg"]), origem="telegram", telegram_chat_id=111))
    res = pipe.push_to_hub("p1", analysis(), [pp()])
    assert res and res["contentId"] == "c-1"
    assert pipe.hub_info("p1")["workspaceId"] == "ws-1"
    assert pipe.approve_in_hub("p1", "telegram:111")["scheduled"]


def test_pipeline_sem_hub_nao_faz_nada(settings, db):
    from src.pipeline import Pipeline

    pipe = Pipeline(settings, db, notifier=type("N", (), {"send": lambda *a, **k: None})())
    assert pipe.hub is None
    assert pipe.approve_in_hub("p1", "x") is None
