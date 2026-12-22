"""تجمیع همهٔ مدل‌ها تا Base.metadata کامل شود (برای Alembic autogenerate).

هر مدل جدیدی که اضافه شد باید همین‌جا هم import شود.
"""

from __future__ import annotations

from app.db.base import Base
from app.models.ai_capacity import AiCapacityLease, AiDailyAllowance
from app.models.assistant_execution import AssistantExecutionReceipt
from app.models.assistant_preferences import AssistantPreferences
from app.models.inventory_catalog import InventoryCatalogEntry, InventoryCatalogProposal
from app.models.account import Account, CardBin
from app.models.wallet_correction import WalletCorrection
from app.models.activity_participant import ActivityParticipant
from app.models.auth import (
    AuthAttempt,
    FamilyInvite,
    LookupAttempt,
    OtpCode,
    Session,
)
from app.models.bill import Bill
from app.models.category import CategoryBudget, CustomCategory, Subcategory
from app.models.document import HouseholdDocument
from app.models.equipment import Equipment, MaintenanceRecord
from app.models.event import FamilyEvent
from app.models.family import Family, Member
from app.models.goal import Goal
from app.models.family_savings import (
    FamilySavingsGoal, FamilySavingsMember, FamilySavingsAccount, FamilySavingsTransfer,
    FamilySavingsTransferSide, FamilyWalletAccess, FamilySavingsOperation,
)
from app.models.holding import Holding
from app.models.join_request import JoinRequest
from app.models.meal import Dish, MealEntry
from app.models.messaging import SmsBridge, SmsMessage, SmsNumber, SmsSender
from app.models.notification import NotificationDismissal, NotificationOpening
from app.models.pet import Pet
from app.models.settings import AppSetting
from app.models.shopping import InventoryItem, ShoppingItem, ShoppingList
from app.models.shopping_sync import ShoppingSyncReceipt
from app.models.task import Task
from app.models.support import SupportAiCounter, SupportSession, SupportErrorCounter, SupportUsageCounter
from app.models.transaction import Transaction, TransactionAllocation, TransactionPhoto
from app.models.vehicle import Vehicle

__all__ = [
    "AssistantPreferences",
    "AiCapacityLease",
    "AiDailyAllowance",
    "Base",
    "Family",
    "Member",
    "Account",
    "CardBin",
    "Transaction",
    "TransactionAllocation",
    "TransactionPhoto",
    "Subcategory",
    "CustomCategory",
    "CategoryBudget",
    "SmsMessage",
    "SmsBridge",
    "SmsSender",
    "SmsNumber",
    "Session",
    "OtpCode",
    "AuthAttempt",
    "LookupAttempt",
    "FamilyInvite",
    "FamilyEvent",
    "AppSetting",
    "Holding",
    "JoinRequest",
    "NotificationDismissal",
    "NotificationOpening",
    "Bill",
    "ShoppingList",
    "ShoppingItem",
    "InventoryItem",
    "InventoryCatalogProposal",
    "ShoppingSyncReceipt",
    "Task",
    "HouseholdDocument",
    "Dish",
    "MealEntry",
    "Equipment",
    "MaintenanceRecord",
    "Vehicle",
    "Goal",
    "ActivityParticipant",
    "Pet",
    "SupportSession",
    "SupportErrorCounter",
    "SupportUsageCounter",
    "SupportAiCounter",
]
