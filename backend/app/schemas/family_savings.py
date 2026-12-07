"""Exact, explicit-confirmation command boundaries for family savings."""
from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.data import TransactionWrite


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    confirmed: Literal[True]


class SavingsTransactionWrite(TransactionWrite):
    model_config = ConfigDict(extra="forbid")


class GoalCreate(Command):
    title: str = Field(min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=2000)
    funding_mode: Literal["family_wallet", "personal_accounts"]
    target_amount: Decimal = Field(gt=0, le=Decimal("999999999999"), decimal_places=2)
    target_date: date | None = None


class GoalEdit(Command):
    base_revision: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=2000)
    target_amount: Decimal = Field(gt=0, le=Decimal("999999999999"), decimal_places=2)
    target_date: date | None = None


class GoalRevision(Command):
    base_revision: int = Field(ge=1)


class AccountSelection(GoalRevision):
    active: bool = True


class WalletWrite(Command):
    action: Literal["create", "update", "delete"] = "create"
    base_revision: int = Field(ge=0)
    transaction_id: UUID | None = None
    transaction: SavingsTransactionWrite | None = None


class GoalTransfer(GoalRevision):
    transaction: SavingsTransactionWrite


class TransferLink(GoalRevision):
    transaction_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


class WalletAccessWrite(Command):
    base_revision: int = Field(ge=0)
    active: bool
