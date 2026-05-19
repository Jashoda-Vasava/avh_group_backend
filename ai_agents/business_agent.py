"""
Starter AI business employee worker.

This module is dependency-light on purpose so it can run in the current backend
without installing extra packages. Connect the `load_*` and `save_*` functions to
MySQL or internal APIs when the automation pipeline is ready.
"""

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable, List


@dataclass
class AutomationTask:
    task_type: str
    title: str
    context: str
    priority: str = "normal"


@dataclass
class AgentResult:
    agent: str
    title: str
    action: str
    approval_required: bool
    created_at: str


@dataclass
class DepartmentAssignment:
    department: str
    task: str
    priority: str
    worker_agent: str
    next_action: str


class CEOAgent:
    def __init__(self, name: str = "CEO Agent") -> None:
        self.name = name

    def assign_company_tasks(self) -> List[DepartmentAssignment]:
        return [
            DepartmentAssignment(
                "Sales Department",
                "Contact every new lead and prepare conversion plan",
                "high",
                "Lead Follow-up Agent",
                "Draft reply, qualify need, and request admin approval before sending",
            ),
            DepartmentAssignment(
                "Finance Department",
                "Check plan expiry, payment status, and billing follow-ups",
                "high",
                "Billing Reminder Agent",
                "Prepare renewal list and payment reminder messages",
            ),
            DepartmentAssignment(
                "Support Department",
                "Review customer issues and prepare fast response drafts",
                "medium",
                "Support Reply Agent",
                "Classify tickets and write reply drafts for admin review",
            ),
            DepartmentAssignment(
                "Marketing Department",
                "Create weekly campaign ideas, SEO keywords, and offer copy",
                "medium",
                "Marketing Agent",
                "Prepare campaign copy, keyword list, and offer message",
            ),
            DepartmentAssignment(
                "Automation Department",
                "Run daily workflow queue and alert admin on failed jobs",
                "high",
                "Python Worker Agent",
                "Check queue, retry failures, and save automation logs",
            ),
            DepartmentAssignment(
                "Data Department",
                "Prepare daily CEO summary with users, leads, plans, and risks",
                "high",
                "Report Agent",
                "Generate executive summary and recommended next actions",
            ),
            DepartmentAssignment(
                "HR Department",
                "Create AI employee SOP, onboarding checklist, and team rules",
                "low",
                "HR Agent",
                "Draft operating process and role checklist",
            ),
        ]

    def create_worker_tasks(self) -> List[AutomationTask]:
        return [
            AutomationTask("lead", "CEO assigned lead conversion", "New leads need follow-up", "high"),
            AutomationTask("billing", "CEO assigned renewal check", "Plans expiring soon need reminders", "high"),
            AutomationTask("support", "CEO assigned support queue", "Open user issues need replies", "medium"),
            AutomationTask("report", "CEO assigned daily report", "Summarize users, leads, billing, risks", "high"),
        ]

    def start_automation(self, worker: "BusinessAIAgent") -> List[AgentResult]:
        assignments = self.assign_company_tasks()
        tasks = self.create_worker_tasks()
        print(f"{self.name} assigned {len(assignments)} department tasks.")
        return worker.run(tasks)


class BusinessAIAgent:
    def __init__(self, name: str, department: str) -> None:
        self.name = name
        self.department = department

    def run(self, tasks: Iterable[AutomationTask]) -> List[AgentResult]:
        return [self.handle_task(task) for task in tasks]

    def handle_task(self, task: AutomationTask) -> AgentResult:
        handlers = {
            "lead": self.prepare_lead_follow_up,
            "billing": self.prepare_billing_reminder,
            "support": self.prepare_support_reply,
            "report": self.prepare_admin_report,
        }
        handler = handlers.get(task.task_type, self.prepare_general_action)
        return AgentResult(
            agent=self.name,
            title=task.title,
            action=handler(task),
            approval_required=task.task_type in {"lead", "billing", "support"},
            created_at=datetime.now(timezone.utc).isoformat(),
        )

    def prepare_lead_follow_up(self, task: AutomationTask) -> str:
        return (
            "Draft a short sales reply, identify the buyer need, ask one clear "
            f"next question, and tag the lead priority as {task.priority}. Context: {task.context}"
        )

    def prepare_billing_reminder(self, task: AutomationTask) -> str:
        return (
            "Prepare a polite renewal reminder with plan benefits, due date, "
            f"and payment help. Context: {task.context}"
        )

    def prepare_support_reply(self, task: AutomationTask) -> str:
        return (
            "Classify the issue, draft a helpful answer, and mark whether admin "
            f"must review before sending. Context: {task.context}"
        )

    def prepare_admin_report(self, task: AutomationTask) -> str:
        return (
            "Create an admin summary with important counts, risks, and three "
            f"recommended next actions. Context: {task.context}"
        )

    def prepare_general_action(self, task: AutomationTask) -> str:
        return f"Review task and prepare the next best action. Context: {task.context}"


def demo_tasks() -> List[AutomationTask]:
    return [
        AutomationTask("lead", "New customer lead", "Lead asked for AI automation pricing", "high"),
        AutomationTask("billing", "Plan renewal", "Customer plan expires in 3 days", "normal"),
        AutomationTask("support", "Login issue", "User cannot access admin dashboard", "high"),
        AutomationTask("report", "Daily admin report", "Summarize users, leads, revenue, and alerts", "normal"),
    ]


if __name__ == "__main__":
    ceo = CEOAgent()
    print("CEO Department Assignments")
    print("--------------------------")
    for assignment in ceo.assign_company_tasks():
        print(f"{assignment.department} | {assignment.priority} | {assignment.worker_agent}")
        print(f"Task: {assignment.task}")
        print(f"Next: {assignment.next_action}")
        print()

    agent = BusinessAIAgent(name="AVH Python AI Employee", department="Automation")
    for result in ceo.start_automation(agent):
        print(f"[{result.created_at}] {result.agent} - {result.title}")
        print(f"Approval required: {result.approval_required}")
        print(result.action)
        print()
