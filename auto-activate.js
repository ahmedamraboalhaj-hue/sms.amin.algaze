// ============================================================
//  auto-activate.js
//  ما إن يتم قبول طلب الحجز في تطبيق SMS:
//  1. يولّد كود سنتر فريد للطالب
//  2. يحفظه في Firestore collection: "centerStudents"
//  3. يُضيف الطالب للمجموعة الصح في السيستم (بوابة الحضور)
//  4. يُبلّغ الطالب بكوده (عبر Firestore realtime)
// ============================================================

// ─── توليد كود سنتر فريد ─────────────────────────────────
function generateCenterCode(groupId, studentPhone) {
  // صيغة الكود: GRP-XXXX-YYYY
  // مثال: G2A-8472-9301
  const prefix = groupId.toUpperCase().replace('_', '');
  const part1 = Math.floor(1000 + Math.random() * 9000);
  const part2 = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${part1}-${part2}`;
}

// ─── التحقق إن الكود مش موجود قبل كده ─────────────────────
async function isCodeUnique(db, code) {
  const snap = await db.collection('centerStudents')
    .where('centerCode', '==', code)
    .limit(1).get();
  return snap.empty;
}

// ─── توليد كود فريد مضمون ──────────────────────────────────
async function generateUniqueCode(db, groupId, studentPhone) {
  let code, unique = false, tries = 0;
  while (!unique && tries < 10) {
    code = generateCenterCode(groupId, studentPhone);
    unique = await isCodeUnique(db, code);
    tries++;
  }
  return code;
}

// ─── تفعيل الطالب بعد قبول الطلب ─────────────────────────
// يُستدعى من تطبيق SMS بدلاً من approveRequest القديمة
async function approveBookingRequest(db, requestId, bookingData) {
  const {
    fullName, studentPhone, parentPhone, address,
    groupId, groupName, groupGrade, groupGradeLabel,
    groupDays, groupTime, amountNumber, transactionCode, phone
  } = bookingData;

  // ١. توليد كود السنتر
  const centerCode = await generateUniqueCode(db, groupId, studentPhone);

  // ٢. بناء كائن الطالب كامل
  const studentObj = {
    // بيانات أساسية
    name:           fullName,
    phone:          studentPhone,
    parentPhone:    parentPhone,
    address:        address,
    // الصف والمجموعة
    grade:          groupGrade,         // systemCode للسيستم
    gradeLabel:     groupGradeLabel,
    groupId:        groupId,
    groupName:      groupName,
    groupDays:      groupDays,
    groupTime:      groupTime,
    // كود السنتر (الأهم)
    centerCode:     centerCode,
    qrCode:         centerCode,         // توافق مع السيستم
    offlineCode:    centerCode,         // توافق مع بوابة الحضور
    // الحالة
    type:           'center',           // طالب سنتر
    status:         'active',
    enrolledGroups: [groupId],
    // الدفع
    payments: {
      [groupId]: {
        amount:          amountNumber,
        senderPhone:     phone,
        transactionCode: transactionCode,
        verifiedAt:      new Date().toISOString(),
        verifiedBy:      'auto_booking',
        status:          'approved',
      }
    },
    // timestamps
    createdAt:  new Date().toISOString(),
    activatedAt: new Date().toISOString(),
    source:     'booking_form',
  };

  const batch = db.batch();

  // ٣. حفظ في centerStudents (النظام الجديد)
  const centerRef = db.collection('centerStudents').doc();
  batch.set(centerRef, studentObj);

  // ٤. حفظ في students (للتوافق مع المنصة القديمة + بوابة الحضور)
  const studentId = centerRef.id;
  const platformRef = db.collection('students').doc(studentId);
  batch.set(platformRef, {
    ...studentObj,
    id: studentId,
  });

  // ٥. إضافة الطالب للمجموعة في السيستم
  const groupRef = db.collection('groups').doc(groupId);
  batch.set(groupRef, {
    id:         groupId,
    name:       groupName,
    grade:      groupGrade,
    gradeLabel: groupGradeLabel,
    days:       groupDays,
    time:       groupTime,
    updatedAt:  new Date().toISOString(),
  }, { merge: true });

  // إضافة الطالب لقائمة المجموعة
  const groupStudentRef = db.collection('groups').doc(groupId)
    .collection('students').doc(studentId);
  batch.set(groupStudentRef, {
    studentId,
    name:       fullName,
    phone:      studentPhone,
    centerCode,
    grade:      groupGrade,
    joinedAt:   new Date().toISOString(),
    status:     'active',
  });

  // ٦. تحديث حالة الطلب
  const reqRef = db.collection('paymentRequests').doc(requestId);
  batch.update(reqRef, {
    status:      'approved',
    studentId:   studentId,
    centerCode:  centerCode,
    verifiedAt:  firebase.firestore.FieldValue.serverTimestamp(),
    activationType: 'center_code',
  });

  // نفس الشيء في bookingRequests لو موجود
  if (bookingData.bookingRequestId) {
    const bkRef = db.collection('bookingRequests').doc(bookingData.bookingRequestId);
    batch.update(bkRef, {
      status:     'approved',
      studentId,
      centerCode,
      verifiedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }

  // ٧. إنشاء notification للطالب (يشوفه لما يسجل دخول)
  const notifRef = db.collection('studentNotifications').doc();
  batch.set(notifRef, {
    studentPhone,
    centerCode,
    groupName,
    groupDays,
    groupTime,
    message: `مرحباً ${fullName}! تم قبول حجزك في ${groupName}. كود السنتر الخاص بك: ${centerCode}`,
    read: false,
    createdAt: new Date().toISOString(),
  });

  await batch.commit();

  return { studentId, centerCode };
}

// ─── تصدير ──────────────────────────────────────────────────
if (typeof module !== 'undefined') {
  module.exports = { approveBookingRequest, generateUniqueCode };
} else {
  window.approveBookingRequest = approveBookingRequest;
  window.generateUniqueCode    = generateUniqueCode;
}
