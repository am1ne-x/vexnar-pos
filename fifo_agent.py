"""
وكيل FIFO - first in first out (أول من يدخل أول من يخرج)

هذا الملف ينفذ وكيلاً يختبر البرنامج ويتأكد من أن كل شيء يسير وفق قاعدة FIFO:
- الذي يدخل أولاً يخرج أولاً
- الذي يدخل آخراً يخرج آخراً
- كل عنصر مرتبط بحساب معين ولا يحدث اختلاط في الحسابات

متطلبات التشغيل: بايثون 3.6 أو أحدث (لا يحتاج لأي مكتبات خارجية)
كيفية التشغيل: python fifo_agent.py
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Dict, List, Optional


@dataclass
class QueueItem:
    """عنصر واحد موجود داخل الطابور (الqueue)"""
    item_id: int
    account: str          # الحساب المرتبط بالعنصر
    data: Any             # البيانات المراد معالجتها
    enqueued_at: str      # وقت إضافة العنصر للطابور
    sequence: int         # ترتيب الإضافة (1, 2, 3...)


class FIFOQueue:
    """تنفيذ طابور FIFO بسيط باستخدام deque من مكتبة collections"""

    def __init__(self, name: str = "FIFO_Queue"):
        self.name = name
        self._items: deque = deque()
        self._counter: int = 0

    def enqueue(self, account: str, data: Any) -> QueueItem:
        """إضافة عنصر في آخر الطابور"""
        self._counter += 1
        item = QueueItem(
            item_id=self._counter,
            account=account,
            data=data,
            enqueued_at=datetime.now().isoformat(),
            sequence=self._counter,
        )
        self._items.append(item)
        return item

    def dequeue(self) -> Optional[QueueItem]:
        """إزالة وإرجاع العنصر من أول الطابور"""
        if self.is_empty():
            return None
        return self._items.popleft()

    def peek(self) -> Optional[QueueItem]:
        """مشاهدة أول عنصر دون إزالته"""
        if self.is_empty():
            return None
        return self._items[0]

    def is_empty(self) -> bool:
        return len(self._items) == 0

    def size(self) -> int:
        return len(self._items)

    def clear(self):
        """تفريغ الطابور بالكامل"""
        self._items.clear()
        self._counter = 0


class FIFOAgent:
    """
    وكيل FIFO يختبر البرنامج ويتأكد من أن كل شيء متعلق بـ FIFO يعمل بشكل صحيح:
    1. أول من يدخل يخرج أولاً
    2. آخر من يدخل يخرج آخراً
    3. الحسابات المرتبطة بالعناصر تبقى صحيحة ولا تتداخل
    """

    def __init__(self, queue: FIFOQueue):
        self.queue = queue
        self.history: List[Dict] = []     # سجل كل العمليات
        self.violations: List[Dict] = []  # المخالفات لقاعدة FIFO
        self.passed: int = 0
        self.failed: int = 0

    def _log(self, action: str, item: Optional[QueueItem], detail: str = ""):
        self.history.append({
            "action": action,
            "item_id": item.item_id if item else None,
            "account": item.account if item else None,
            "sequence": item.sequence if item else None,
            "detail": detail,
            "at": datetime.now().isoformat(),
        })

    def enqueue_item(self, account: str, data: Any) -> QueueItem:
        item = self.queue.enqueue(account, data)
        self._log("enqueue", item, f"تمت إضافة البيانات: {data}")
        return item

    def dequeue_item(self) -> Optional[QueueItem]:
        item = self.queue.dequeue()
        self._log("dequeue", item, "تم إخراج عنصر من الطابور")
        return item

    # ------------------------------------------------------------------
    # الاختبارات
    # ------------------------------------------------------------------

    def test_fifo_order(self, accounts_data: List[tuple]) -> Dict:
        """
        اختبار الترتيب العام لـ FIFO.
        نتوقع أن العناصر تخرج بنفس الترتيب الذي أُضيفت به تماماً.
        """
        self.queue.clear()
        self.history.clear()
        self.violations.clear()

        expected_order: List[int] = []

        # phase 1: إضافة جميع العناصر
        for account, data in accounts_data:
            item = self.enqueue_item(account, data)
            expected_order.append(item.item_id)

        # phase 2: إخراج جميع العناصر وتسجيل الترتيب الفعلي
        actual_order: List[int] = []
        while not self.queue.is_empty():
            item = self.dequeue_item()
            if item is not None:
                actual_order.append(item.item_id)

        passed = actual_order == expected_order
        if passed:
            self.passed += 1
        else:
            self.failed += 1
            self.violations.append({
                "test": "fifo_order",
                "expected": expected_order,
                "actual": actual_order,
                "detail": "ترتيب الإخراج لا يطابق ترتيب الإضافة",
            })

        return {
            "test": "fifo_order",
            "passed": passed,
            "expected": expected_order,
            "actual": actual_order,
        }

    def test_first_in_first_out(self) -> Dict:
        """
        اختبار مباشر: العنصر الذي أُضيف أولاً يجب أن يكون أول ما يخرج.
        """
        self.queue.clear()

        first = self.enqueue_item("الحساب_أ", "أول عنصر")
        second = self.enqueue_item("الحساب_ب", "ثاني عنصر")
        third = self.enqueue_item("الحساب_ج", "ثالث عنصر")

        out1 = self.dequeue_item()
        out2 = self.dequeue_item()
        out3 = self.dequeue_item()

        passed = (
            out1 is not None and out1.item_id == first.item_id and
            out2 is not None and out2.item_id == second.item_id and
            out3 is not None and out3.item_id == third.item_id
        )

        if passed:
            self.passed += 1
        else:
            self.failed += 1
            self.violations.append({
                "test": "first_in_first_out",
                "expected": [first.item_id, second.item_id, third.item_id],
                "actual": [
                    out1.item_id if out1 else None,
                    out2.item_id if out2 else None,
                    out3.item_id if out3 else None,
                ],
                "detail": "العنصر الأول الذي دخل لم يخرج أولاً",
            })

        return {
            "test": "first_in_first_out",
            "passed": passed,
        }

    def test_last_in_last_out(self) -> Dict:
        """
        اختبار: العنصر الذي يدخل آخراً يجب أن يخرج آخراً.
        (في FIFO آخر عنصر يدخل يكون في آخر الطابور ويخرج آخراً)
        """
        self.queue.clear()

        items = []
        for i in range(5):
            items.append(self.enqueue_item(f"الحساب_{i}", f"عنصر رقم {i}"))

        last_item = items[-1]

        # إخراج جميع العناصر ما عدا الأخير
        while self.queue.size() > 1:
            self.dequeue_item()

        final = self.dequeue_item()

        passed = final is not None and final.item_id == last_item.item_id

        if passed:
            self.passed += 1
        else:
            self.failed += 1
            self.violations.append({
                "test": "last_in_last_out",
                "expected": last_item.item_id,
                "actual": final.item_id if final else None,
                "detail": "آخر عنصر دخل لم يخرج آخراً",
            })

        return {
            "test": "last_in_last_out",
            "passed": passed,
        }

    def test_accounts_integrity(self, accounts_data: List[tuple]) -> Dict:
        """
        التحقق من صحة الحسابات: كل عنصر خرج يجب أن يكون مربوطاً بنفس الحساب
        الذي أُضيف به، ولا يوجد اختلاط بين الحسابات.
        """
        self.queue.clear()

        expected_map: Dict[int, str] = {}  # item_id -> الحساب المتوقع

        for account, data in accounts_data:
            item = self.enqueue_item(account, data)
            expected_map[item.item_id] = account

        passed = True
        mismatches: List[Dict] = []

        while not self.queue.is_empty():
            item = self.dequeue_item()
            if item is not None:
                expected_account = expected_map.get(item.item_id)
                if expected_account != item.account:
                    passed = False
                    mismatches.append({
                        "item_id": item.item_id,
                        "expected_account": expected_account,
                        "actual_account": item.account,
                    })

        if passed:
            self.passed += 1
        else:
            self.failed += 1
            self.violations.append({
                "test": "accounts_integrity",
                "mismatches": mismatches,
                "detail": "تم الربط بين عنصر وحساب غير صحيح",
            })

        return {
            "test": "accounts_integrity",
            "passed": passed,
            "mismatches": mismatches,
        }

    # ------------------------------------------------------------------
    # تشغيل جميع الاختبارات والتقرير
    # ------------------------------------------------------------------

    def run_all_tests(self, accounts_data: Optional[List[tuple]] = None) -> Dict:
        """تشغيل كل اختبارات FIFO وإرجاع تقرير شامل"""
        if accounts_data is None:
            accounts_data = [
                ("حساب_أحمد", "مبلغ 100 ريال"),
                ("حساب_سارة", "مبلغ 250 ريال"),
                ("حساب_محمد", "مبلغ 500 ريال"),
                ("حساب_لينا", "مبلغ 120 ريال"),
                ("حساب_عمر", "مبلغ 330 ريال"),
            ]

        results = {
            "fifo_order": self.test_fifo_order(accounts_data),
            "first_in_first_out": self.test_first_in_first_out(),
            "last_in_last_out": self.test_last_in_last_out(),
            "accounts_integrity": self.test_accounts_integrity(accounts_data),
        }

        all_passed = all(r["passed"] for r in results.values())

        return {
            "all_passed": all_passed,
            "total_tests": len(results),
            "passed": self.passed,
            "failed": self.failed,
            "results": results,
            "violations": self.violations,
            "history": self.history,
        }

    def print_report(self, report: Dict):
        """طباعة التقرير النهائي باللغة العربية"""
        print("=" * 60)
        print("تقرير وكيل FIFO - فحص أول من يدخل أول من يخرج")
        print("=" * 60)
        status = "✅ نجح جميع الاختبارات" if report["all_passed"] else "❌ هناك مخاطر/Mخالفات"
        print(f"النتيجة الإجمالية: {status}")
        print(f"عدد الاختبارات: {report['total_tests']}")
        print(f"نجح: {report['passed']} | فشل: {report['failed']}")
        print("-" * 60)

        for name, res in report["results"].items():
            mark = "✅" if res["passed"] else "❌"
            print(f"{mark} اختبار: {name}")
            if not res["passed"]:
                print(f"   التفاصيل: {res.get('detail', '')}")

        if report["violations"]:
            print("-" * 60)
            print("المخالفات المكتشفة:")
            for v in report["violations"]:
                print(f"   - {v.get('test', 'غير معروف')}: {v.get('detail', '')}")

        print("=" * 60)


if __name__ == "__main__":
    # --- مثال على الاستخدام ---
    queue = FIFOQueue("طابور الحسابات الرئيسي")
    agent = FIFOAgent(queue)

    # بيانات حسابات تجريبية للاختبار
    test_accounts = [
        ("حساب_أحمد", "تحويل 100 ريال"),
        ("حساب_سارة", "تحويل 250 ريال"),
        ("حساب_محمد", "تحويل 500 ريال"),
        ("حساب_لينا", "تحويل 120 ريال"),
        ("حساب_عمر", "تحويل 330 ريال"),
    ]

    report = agent.run_all_tests(test_accounts)
    agent.print_report(report)