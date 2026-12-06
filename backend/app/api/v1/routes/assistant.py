"""Authenticated contextual reports and separately confirmed, receipted actions."""

import json
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.api.deps import get_tenant_member
from app.db.session import get_db
from app.models.family import Member
from app.schemas.assistant import (
    AssistantAnalyzeIn,
    ContextAnalyzeIn,
    ExecuteActionIn,
    PrepareActionIn,
    SuggestionFeedbackIn,
    AssistantPreferencesIn,
)
from app.services import assistant_actions, assistant_preferences, assistant_suggestions, contextual_assistant, household_assistant
from app.services.assistant_catalog import TOOLS, revision
from app.services.assistant_catalog_access import available
from app.core.feature_policy import feature_state

router = APIRouter(prefix="/assistant")
TenantMember = Annotated[Member, Depends(get_tenant_member)]
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/capabilities")
def capabilities(response: Response, member: TenantMember):
    response.headers["Cache-Control"] = "no-store"
    return household_assistant.capabilities()


@router.post("/analyze")
def analyze(body: AssistantAnalyzeIn, member: TenantMember, db: DbSession):
    result = household_assistant.analyze(db, member, body.text, body.scope)
    return Response(
        json.dumps(result, ensure_ascii=False, default=str), media_type="application/json",
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


def private_response(value):
    return Response(json.dumps(value, ensure_ascii=False, default=str),
                    media_type="application/json",
                     headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


@router.get("/catalog")
def catalog(member: TenantMember):
    return private_response({"revision": revision(),
                             "capabilities": [{**item.metadata(), "state": feature_state(item.feature)}
                                              for item in available(member)],
                             "tools": [item.metadata() for item in TOOLS.values()
                                       if feature_state(item.feature) == "enabled"]})


@router.get("/suggestions")
def suggestions(member: TenantMember, db: DbSession):
    return private_response(assistant_suggestions.suggestions(db, member))


@router.post("/suggestions/feedback")
def suggestion_feedback(body: SuggestionFeedbackIn, member: TenantMember, db: DbSession):
    return private_response(assistant_suggestions.give_feedback(
        db, member, body.suggestion_token, body.outcome,
    ))


@router.patch("/preferences")
def preferences(body: AssistantPreferencesIn, member: TenantMember, db: DbSession):
    return private_response(assistant_preferences.update(
        db, member, hidden_topics=body.hidden_topics, reset=body.reset,
    ))


@router.post("/report")
def report(body: ContextAnalyzeIn, member: TenantMember, db: DbSession):
    return private_response(contextual_assistant.analyze(db, member, body.text))


@router.post("/prepare-action")
def prepare_action(body: PrepareActionIn, member: TenantMember, db: DbSession):
    return private_response(assistant_actions.prepare(db, member, body))


@router.post("/execute")
def execute_action(body: ExecuteActionIn, member: TenantMember, db: DbSession):
    return private_response(assistant_actions.execute(db, member, body.review_token))


@router.get("/receipt/{operation_id}")
def action_receipt(operation_id: UUID, member: TenantMember, db: DbSession):
    return private_response(assistant_actions.receipt(db, member, operation_id))
