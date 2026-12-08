"""An allowlisted envelope around existing domain write contracts, not raw HTTP replay."""
from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ResourceName = Literal["transactions", "bills", "events", "vehicles", "pets", "equipment", "activities", "goals", "children", "profiles"]


class ResourceMutation(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    operation_id: uuid.UUID
    entity_id: uuid.UUID
    resource: ResourceName
    method: Literal["POST", "PATCH", "DELETE"]
    body: dict[str, Any] = Field(default_factory=dict)
    expected: dict[str, Any] | None = None

    @model_validator(mode="after")
    def guard(self):
        if (self.method == "POST") != (self.expected is None):
            raise ValueError("A create has no prior version; other writes require the displayed version.")
        if len(__import__("json").dumps(self.body)) > 4_000_000:
            raise ValueError("Mutation payload too large.")
        return self
