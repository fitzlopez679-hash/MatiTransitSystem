/* End-to-end API smoke test. Run: node --env-file=.env test-api.js */
const { DatabaseSync } = require('node:sqlite');
const BASE = 'http://127.0.0.1:' + (process.env.PORT || 3000);
const STAFF = process.env.STAFF_ACCESS_KEY || '';
const DB = process.env.DB_FILE || 'mati.db';

async function call(method, path, body, token) {
  const r = await fetch(BASE + '/api/' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(STAFF ? { 'X-Staff-Key': STAFF } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(path + ' -> ' + r.status + ' ' + (j.error || '')); e.status = r.status; throw e; }
  return j;
}
const ok = m => console.log('  ok:', m);
let pass = 0, fail = 0;
async function step(name, fn) { try { await fn(); pass++; } catch (e) { fail++; console.log('  FAIL:', name, '-', e.message); } }

(async () => {
  const adminEmail = 'erd-admin@example.com', adminPw = 'secret1';
  let adminTok;
  await step('admin register/login', async () => {
    try { await call('POST', 'register', { role: 'admin', name: 'ERD Admin', email: adminEmail, phone: '09170000000', password: adminPw, inviteCode: process.env.ADMIN_INVITE_CODE }); ok('admin registered'); }
    catch (e) { if (e.status !== 409 && e.status !== 400) throw e; }
    adminTok = (await call('POST', 'login', { role: 'admin', id: adminEmail, password: adminPw })).token; ok('admin logged in');
    const clientAdminLogin = await call('POST', 'login', { role: 'client', id: adminEmail, password: adminPw });
    if (clientAdminLogin.user.role !== 'admin') throw new Error('client login did not identify an administrator account');
    ok('admin can log in through client login');
  });

  const stamp = Date.now();
  const driverEmail = `erd-driver-${stamp}@example.com`, commuterEmail = `erd-commuter-${stamp}@example.com`, pw = 'secret1';
  let driverTok, commuterTok, otherTok, vehicleId, routeId, tariffId, tripId, bookingId, reviewBookingId, rideRequestId, secondRideRequestId, driverId, complaintId, associationId;
  let operatorId;

  await step('driver register/login', async () => {
    await call('POST', 'register', { role: 'driver', name: 'Test Driver', email: driverEmail, phone: '09181111111', address: 'Dahican', password: pw });
    driverTok = (await call('POST', 'login', { role: 'driver', id: driverEmail, password: pw })).token;
    const st = await call('GET', 'driver/state', null, driverTok);
    const contact = await call('PATCH', 'profile/contact', { phone: '09181111111' }, driverTok);
    if (contact.phone !== '09181111111') throw new Error('driver contact number could not be updated');
    operatorId = st.operator.operator_id; driverId = st.driver.driver_id; ok('driver logged in, operator #' + operatorId);
  });

  await step('driver photo upload is authenticated and validated', async () => {
    let unauthorized = false;
    try { await call('PATCH', 'driver/profile-photo', { photo: 'data:image/jpeg;base64,AA==' }); }
    catch (e) { if (e.status !== 401) throw e; unauthorized = true; }
    if (!unauthorized) throw new Error('unauthenticated photo upload was accepted');
    ok('unauthenticated upload rejected');
    const photo = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 0]).toString('base64');
    await call('PATCH', 'driver/profile-photo', { photo }, driverTok);
    const state = await call('GET', 'driver/state', null, driverTok);
    if (state.driver.driver_profile_photo !== photo) throw new Error('profile photo was not saved');
    try { await call('PATCH', 'driver/profile-photo', { photo: 'data:image/svg+xml;base64,AA==' }, driverTok); }
    catch (e) { if (e.status === 400) { ok('unsupported image type rejected'); return; } throw e; }
    throw new Error('unsupported image type was accepted');
  });

  await step('driver cannot go available without a TODA', async () => {
    try { await call('PATCH', 'driver/availability', { available: true }, driverTok); }
    catch (e) { if (e.status === 400) { ok('missing TODA rejected'); return; } throw e; }
    throw new Error('driver became available without an assigned TODA');
  });

  await step('vehicle picture must be an image', async () => {
    try {
      await call('POST', 'vehicles', {
        vehicle_type: 'Tricycle', plate_number: 'PHOTO-' + stamp, passenger_capacity: 4,
        docs: { d_ph: { name: 'vehicle.pdf', data: 'data:application/pdf;base64,JVBERi0xLjQK' } }
      }, driverTok);
    } catch (e) {
      if (e.status === 400 && /Vehicle photo/.test(e.message)) { ok('PDF rejected for vehicle picture'); return; }
      throw e;
    }
    throw new Error('PDF was accepted as the vehicle picture');
  });

  await step('insert approved vehicle (direct, docs skipped)', async () => {
    const db = new DatabaseSync(DB); db.exec('PRAGMA foreign_keys=ON;');
    vehicleId = Number(db.prepare("INSERT INTO vehicle(vehicle_operator_id,plate_number,vehicle_type,passenger_capacity,vehicle_registration_number,vehicle_registration_status) VALUES(?,?,?,?,?,?)").run(operatorId, 'TEST-' + stamp, 'Tricycle', 4, 'PUV-TEST-' + stamp, 'approved').lastInsertRowid);
    db.close(); ok('vehicle #' + vehicleId);
  });

  await step('admin: association + route + tariff', async () => {
    const a = await call('POST', 'admin/associations', { assoc_name: 'Test TODA ' + stamp, assoc_number: 'T-' + stamp, service_areas: ['Dahican', 'Central'] }, adminTok); associationId = a.assoc_id; ok('association #' + a.assoc_id);
    await call('PATCH', `admin/operators/${operatorId}/association`, { assoc_id: associationId }, adminTok);
    const r = await call('POST', 'admin/routes', { route_name: 'Test Route ' + stamp, route_origin: 'City Proper', route_destination: 'Dahican', route_description: 'Test' }, adminTok); routeId = r.route_id; ok('route #' + routeId);
    const t = await call('POST', 'admin/tariffs', { tariff_route_id: routeId, vehicle_type: 'Tricycle', regular_fare: 15, discounted_fare: 12, effective_date: '2020-01-01' }, adminTok); tariffId = t.tariff_id; ok('tariff #' + tariffId);
  });

  await step('driver availability is visible and can be turned off', async () => {
    await call('PATCH', 'driver/availability', { available: true }, driverTok);
    const s = await call('GET', 'driver/state', null, driverTok);
    if (!s.driver.driver_available || !s.association.service_areas.includes('Dahican')) throw new Error('driver availability or TODA areas missing');
    await call('PATCH', 'driver/availability', { available: false }, driverTok);
    const after = await call('GET', 'driver/state', null, driverTok);
    if (after.driver.driver_available) throw new Error('driver remained available');
    ok('availability state and TODA area data work'); ok('tariff #' + tariffId);
  });

  await step('driver can rotate initial password', async () => {
    await call('PATCH', 'driver/password', { current_password: pw, new_password: 'driver-pass-next' }, driverTok);
    try { await call('POST', 'login', { role: 'driver', id: driverEmail, password: pw }); }
    catch (e) { if (e.status !== 401) throw e; }
    driverTok = (await call('POST', 'login', { role: 'driver', id: driverEmail, password: 'driver-pass-next' })).token;
    ok('driver password updated'); ok('tariff #' + tariffId);
  });

  await step('driver schedules trip', async () => {
    const dep = new Date(Date.now() + 3600e3).toISOString();
    const r = await call('POST', 'trips', { route_id: routeId, vehicle_id: vehicleId, departure_time: dep, available_seats: 4 }, driverTok); tripId = r.trip_id; ok('trip #' + tripId);
  });

  await step('commuter register/login + browse', async () => {
    await call('POST', 'register', { role: 'commuter', first: 'Test', last: 'Commuter', email: commuterEmail, address: 'Mati', phone: '09171234567', password: pw });
    commuterTok = (await call('POST', 'login', { role: 'commuter', id: commuterEmail, password: pw })).token;
    const contact = await call('GET', 'me', null, commuterTok);
    if (contact.user.phone !== '09171234567') throw new Error('commuter contact number was not saved');
    let invalidContactRejected = false;
    try { await call('PATCH', 'profile/contact', { phone: 'not a phone number' }, commuterTok); }
    catch (e) { if (e.status !== 400) throw e; invalidContactRejected = true; }
    if (!invalidContactRejected) throw new Error('invalid contact number was accepted');
    await call('PATCH', 'profile/contact', { phone: '09171234568' }, commuterTok);
    const routes = await call('GET', 'routes', null, commuterTok); if (!routes.length) throw new Error('no routes');
    const trips = await call('GET', 'trips?route_id=' + routeId, null, commuterTok);
    if (!trips.length) throw new Error('no trips');
    if (trips.some(trip => trip.driver_phone)) throw new Error('driver phone was exposed before a booking was confirmed');
    ok('sees ' + trips.length + ' trip(s) without pre-booking contact details');
    await call('PATCH', 'driver/availability', { available: true }, driverTok);
    const available = await call('GET', 'available-drivers', null, commuterTok);
    const listedDriver = available.find(d => d.driver_name === 'Test Driver' && d.assoc_name === 'Test TODA ' + stamp
      && d.service_areas.includes('Dahican') && d.profile_photo && d.review_count === 0 && Array.isArray(d.reviews));
    if (!listedDriver)
      throw new Error('commuter did not see the available driver and TODA coverage');
    driverId = listedDriver.driver_id;
    ok('commuter sees available driver, profile photo, and review data');
  });

  await step('commuter sends a nearby on-demand request; driver responds', async () => {
    const requestBody = { driver_id: driverId, origin: 'Dahican', destination: 'Central', service_area: 'Dahican', fare_estimate: 40 };
    let unauthorized = false;
    try { await call('POST', 'ride-requests', requestBody); }
    catch (e) { if (e.status !== 401) throw e; unauthorized = true; }
    if (!unauthorized) throw new Error('unauthenticated ride request was accepted');
    const created = await call('POST', 'ride-requests', requestBody, commuterTok);
    rideRequestId = created.request_id;
    const mine = await call('GET', 'ride-requests', null, commuterTok);
    const pendingRequest = mine.find(x => x.request_id === rideRequestId && x.request_status === 'pending');
    if (!pendingRequest)
      throw new Error('ride request was not listed');
    if ('driver_phone' in pendingRequest) throw new Error('driver phone was exposed to a commuter');
    const notifications = await call('GET', 'notifications', null, driverTok);
    if (!notifications.some(x => x.notification_title === 'New ride request'
      && x.notification_message.includes('Test Commuter')
      && x.notification_type === 'ride_request' && x.notification_request_id === rideRequestId))
      throw new Error('driver was not notified about the incoming ride request');
    let locationApiRetired = true;
    for (const method of ['PUT', 'DELETE']) {
      try { await call(method, `ride-requests/${rideRequestId}/location`, {}, commuterTok); locationApiRetired = false; }
      catch (e) { if (e.status !== 404) throw e; }
    }
    if (!locationApiRetired) throw new Error('retired ride location endpoint is still available');
    const pendingDriver = (await call('GET', 'available-drivers', null, commuterTok)).find(x => x.driver_id === driverId);
    if (!pendingDriver || pendingDriver.pending_request_id !== rideRequestId)
      throw new Error('driver card did not reflect the pending request');
    let duplicateRejected = false;
    try { await call('POST', 'ride-requests', requestBody, commuterTok); }
    catch (e) { if (e.status !== 409) throw e; duplicateRejected = true; }
    if (!duplicateRejected) throw new Error('duplicate pending ride request was accepted');
    let areaRejected = false;
    try { await call('POST', 'ride-requests', { ...requestBody, service_area: 'Taguibo' }, commuterTok); }
    catch (e) { if (e.status !== 400) throw e; areaRejected = true; }
    if (!areaRejected) throw new Error('request for an unserved area was accepted');

    const otherEmail = `erd-other-commuter-${stamp}@example.com`;
    await call('POST', 'register', { role: 'commuter', first: 'Other', last: 'Commuter', email: otherEmail, address: 'Mati', phone: '09221234567', password: pw });
    otherTok = (await call('POST', 'login', { role: 'commuter', id: otherEmail, password: pw })).token;
    const second = await call('POST', 'ride-requests', requestBody, otherTok);
    secondRideRequestId = second.request_id;
    const state = await call('GET', 'driver/state', null, driverTok);
    const driverPendingRequest = state.ride_requests.find(x => x.request_id === rideRequestId && x.request_status === 'pending');
    if (!driverPendingRequest)
      throw new Error('driver did not receive the ride request');
    if (driverPendingRequest.commuter_firstname !== 'Test' || driverPendingRequest.commuter_lastname !== 'Commuter'
      || driverPendingRequest.commuter_phone !== '09171234568' || 'request_pickup_lat' in driverPendingRequest)
      throw new Error('pending ride did not share the passenger name and phone with its driver');

    await call('PATCH', 'ride-requests/' + rideRequestId + '/status', { status: 'accepted' }, driverTok);
    const accepted = await call('GET', 'ride-requests', null, commuterTok);
    const otherRequests = await call('GET', 'ride-requests', null, otherTok);
    const driverState = await call('GET', 'driver/state', null, driverTok);
    const acceptedRequest = accepted.find(x => x.request_id === rideRequestId && x.request_status === 'accepted');
    const driverAcceptedRequest = driverState.ride_requests.find(x => x.request_id === rideRequestId && x.request_status === 'accepted');
    if (!acceptedRequest || 'driver_phone' in acceptedRequest
      || !otherRequests.some(x => x.request_id === secondRideRequestId && x.request_status === 'pending')
      || !driverState.driver.driver_available)
      throw new Error('driver acceptance did not update request state and availability');
    if (!driverAcceptedRequest || driverAcceptedRequest.commuter_firstname !== 'Test'
      || driverAcceptedRequest.commuter_lastname !== 'Commuter'
      || driverAcceptedRequest.commuter_phone !== '09171234568')
      throw new Error('accepted request did not share the commuter contact number with its driver');
    let visibleDriver = (await call('GET', 'available-drivers', null, commuterTok))
      .find(x => x.driver_id === driverId);
    if (!visibleDriver || visibleDriver.active_rides !== 1)
      throw new Error('online driver disappeared from the commuter list while carrying a passenger');
    const concurrent = await call('POST', 'ride-requests', requestBody, commuterTok);
    const concurrentId = concurrent.request_id;
    await call('PATCH', 'ride-requests/' + concurrentId + '/status', { status: 'accepted' }, driverTok);
    await call('PATCH', 'driver/availability', { available: true }, driverTok);
    const onlineWithPassengers = await call('GET', 'driver/state', null, driverTok);
    visibleDriver = (await call('GET', 'available-drivers', null, commuterTok))
      .find(x => x.driver_id === driverId);
    if (!onlineWithPassengers.driver.driver_available
      || onlineWithPassengers.ride_requests.filter(x => x.request_status === 'accepted').length !== 2
      || !visibleDriver || visibleDriver.active_rides !== 2)
      throw new Error('driver could not stay online and accept another ride while carrying a passenger');
    await call('PATCH', 'ride-requests/' + rideRequestId + '/status', { status: 'completed' }, driverTok);
    await call('PATCH', 'ride-requests/' + concurrentId + '/status', { status: 'completed' }, driverTok);
    let completed = await call('GET', 'ride-requests', null, commuterTok);
    if (!completed.some(x => x.request_id === rideRequestId && x.request_status === 'completed'))
      throw new Error('completed ride request was not updated');
    const driverHistory = await call('GET', 'driver/state', null, driverTok);
    const completedDriverRequest = driverHistory.ride_requests.find(x => x.request_id === rideRequestId && x.request_status === 'completed');
    if (!completedDriverRequest || completedDriverRequest.commuter_phone)
      throw new Error('completed ride request history retained the passenger phone number');
    const rideReview = await call('POST', 'ride-requests/' + rideRequestId + '/review',
      { rating: 4, comment: 'Safe and on time.' }, commuterTok);
    completed = await call('GET', 'ride-requests', null, commuterTok);
    if (!completed.some(x => x.request_id === rideRequestId && x.review_id === rideReview.review_id))
      throw new Error('completed on-demand ride could not be reviewed');
    let otherReviewRejected = false;
    try { await call('POST', 'ride-requests/' + rideRequestId + '/review', { rating: 4 }, otherTok); }
    catch (e) { if (e.status !== 404) throw e; otherReviewRejected = true; }
    if (!otherReviewRejected) throw new Error('another commuter reviewed someone else’s ride request');

    await call('PATCH', 'driver/availability', { available: true }, driverTok);
    const another = await call('POST', 'ride-requests', requestBody, commuterTok);
    const anotherId = another.request_id;
    await call('PATCH', 'ride-requests/' + anotherId + '/status', { status: 'accepted' }, driverTok);
    await call('POST', 'ride-requests/' + anotherId + '/cancel', {}, commuterTok);
    const afterCancel = await call('GET', 'driver/state', null, driverTok);
    const cancelledRequest = (await call('GET', 'ride-requests', null, commuterTok)).find(x => x.request_id === anotherId);
    const cancelledDriverRequest = afterCancel.ride_requests.find(x => x.request_id === anotherId);
    if (!afterCancel.driver.driver_available
      || !cancelledRequest || cancelledRequest.request_status !== 'cancelled'
      || !cancelledDriverRequest || cancelledDriverRequest.commuter_phone)
      throw new Error('cancellation did not clear contact details while preserving driver availability');
    ok('requests can be accepted concurrently, completed, and cancelled while the driver stays online');
  });

  await step('commuter books + cancels', async () => {
    const b = await call('POST', 'bookings', { trip_id: tripId, passengers: 2, discount: true }, commuterTok); bookingId = b.booking_id; ok('booking #' + bookingId + ' total ₱' + b.total_fare);
    const list = await call('GET', 'bookings', null, commuterTok);
    if (!list.length) throw new Error('booking not listed');
    if ('driver_phone' in list[0]) throw new Error('confirmed booking exposed the driver contact number to the commuter');
    const driverBookings = await call('GET', 'driver/state', null, driverTok);
    if (!driverBookings.bookings.some(x => x.booking_id === bookingId && x.commuter_phone === '09171234568'))
      throw new Error('confirmed booking did not share the commuter contact number with the driver');
    await call('POST', 'bookings/' + bookingId + '/cancel', {}, commuterTok); ok('cancelled booking');
    const cancelledBooking = (await call('GET', 'bookings', null, commuterTok)).find(x => x.booking_id === bookingId);
    const cancelledDriverBookings = await call('GET', 'driver/state', null, driverTok);
    if (!cancelledBooking || 'driver_phone' in cancelledBooking
        || cancelledDriverBookings.bookings.some(x => x.booking_id === bookingId && x.commuter_phone))
      throw new Error('cancelled booking retained contact details');
    let reviewRejected = false;
    try { await call('POST', 'bookings/' + bookingId + '/review', { rating: 5, comment: 'Not completed' }, commuterTok); }
    catch (e) { if (e.status !== 400) throw e; reviewRejected = true; }
    if (!reviewRejected) throw new Error('cancelled booking was reviewable');
    ok('cancelled booking cannot be reviewed');
    const after = await call('GET', 'bookings', null, commuterTok); if (after[0].booking_status !== 'cancelled') throw new Error('not cancelled'); ok('status cancelled');
  });

  await step('commuter files complaint; admin resolves', async () => {
    const c = await call('POST', 'complaints', { complaint_type: 'Overcharging', complaint_description: 'Charged extra' }, commuterTok); complaintId = c.complaint_id; ok('complaint #' + complaintId);
    const mine = await call('GET', 'complaints', null, commuterTok); if (!mine.length) throw new Error('not listed');
    const all = await call('GET', 'admin/complaints', null, adminTok); if (!all.length) throw new Error('admin sees none');
    await call('PATCH', 'admin/complaints/' + complaintId, { complaint_status: 'resolved' }, adminTok); ok('resolved');
  });

  await step('driver sees bookings/trips; trip status flow', async () => {
    const booking = await call('POST', 'bookings', { trip_id: tripId, passengers: 1 }, commuterTok);
    reviewBookingId = booking.booking_id;
    const st = await call('GET', 'driver/state', null, driverTok); if (!st.bookings.length) throw new Error('driver sees no bookings'); ok('driver bookings: ' + st.bookings.length);
    await call('PATCH', 'trips/' + tripId + '/status', { status: 'ongoing' }, driverTok); ok('trip ongoing');
    await call('PATCH', 'trips/' + tripId + '/status', { status: 'completed' }, driverTok); ok('trip completed');
    await call('PATCH', 'driver/availability', { available: false }, driverTok);
  });

  await step('only the booking owner can review a completed trip once', async () => {
    let unauthorized = false;
    try { await call('POST', 'bookings/' + reviewBookingId + '/review', { rating: 5 }, null); }
    catch (e) { if (e.status !== 401) throw e; unauthorized = true; }
    if (!unauthorized) throw new Error('unauthenticated review was accepted');
    ok('unauthenticated review rejected');
    await call('PATCH', 'driver/availability', { available: true }, driverTok);
    let available = await call('GET', 'available-drivers', null, commuterTok);
    let driver = available.find(d => d.driver_name === 'Test Driver');
    if (!driver || !driver.reviewable_bookings.some(b => b.booking_id === reviewBookingId))
      throw new Error('completed booking was not available for review');
    let invalidRatingRejected = false;
    try { await call('POST', 'bookings/' + reviewBookingId + '/review', { rating: 0 }, commuterTok); }
    catch (e) { if (e.status !== 400) throw e; invalidRatingRejected = true; }
    if (!invalidRatingRejected) throw new Error('invalid rating was accepted');
    const longComment = 'x'.repeat(281);
    let longCommentRejected = false;
    try { await call('POST', 'bookings/' + reviewBookingId + '/review', { rating: 5, comment: longComment }, commuterTok); }
    catch (e) { if (e.status !== 400) throw e; longCommentRejected = true; }
    if (!longCommentRejected) throw new Error('overlong review comment was accepted');
    const review = await call('POST', 'bookings/' + reviewBookingId + '/review', { rating: 5, comment: 'Friendly and helpful.' }, commuterTok);
    if (review.rating !== 5) throw new Error('review rating was not saved');
    const ownBookings = await call('GET', 'bookings', null, commuterTok);
    if (!ownBookings.some(b => b.booking_id === reviewBookingId && b.review_id === review.review_id))
      throw new Error('review was not included with the booking');
    let duplicateRejected = false;
    try { await call('POST', 'bookings/' + reviewBookingId + '/review', { rating: 4 }, commuterTok); }
    catch (e) { if (e.status !== 409) throw e; duplicateRejected = true; }
    if (!duplicateRejected) throw new Error('duplicate review was accepted');
    ok('duplicate review rejected');

    let ownerRejected = false;
    try { await call('POST', 'bookings/' + reviewBookingId + '/review', { rating: 4 }, otherTok); }
    catch (e) { if (e.status !== 404) throw e; ownerRejected = true; }
    if (!ownerRejected) throw new Error('another commuter reviewed someone else’s booking');
    ok('another commuter cannot review this booking');

    available = await call('GET', 'available-drivers', null, commuterTok);
    driver = available.find(d => d.driver_name === 'Test Driver');
    if (!driver || driver.average_rating !== 4.5 || driver.review_count !== 2
      || !driver.reviews.some(r => r.comment === 'Friendly and helpful.')
      || !driver.reviews.some(r => r.comment === 'Safe and on time.')
      || driver.reviewable_bookings.some(b => b.booking_id === reviewBookingId))
      throw new Error('driver review summary or eligibility was not updated: '
        + JSON.stringify(driver && { average_rating: driver.average_rating, review_count: driver.review_count, reviews: driver.reviews, reviewable_bookings: driver.reviewable_bookings }));
    await call('PATCH', 'driver/profile-photo', { photo: null }, driverTok);
    const state = await call('GET', 'driver/state', null, driverTok);
    if (state.driver.driver_profile_photo !== null) throw new Error('profile photo was not removed');
    ok('completed review appears in the driver card summary');
  });

  await step('notifications + admin notification broadcast', async () => {
    const n = await call('GET', 'notifications', null, commuterTok); if (!n.length) throw new Error('no notifications for commuter'); ok('commuter notifications: ' + n.length);
    const s = await call('POST', 'admin/notifications', { audience: 'commuters', title: 'Hello', message: 'Test broadcast' }, adminTok);
    const commuterNotifications = await call('GET', 'notifications', null, commuterTok);
    if (!commuterNotifications.some(x => x.notification_title === 'Hello'
      && x.notification_type == null && x.notification_request_id == null))
      throw new Error('admin broadcast should remain an unlinked message notification');
    ok('broadcast to ' + s.sent);
  });

  await step('admin overview + lists', async () => {
    const o = await call('GET', 'admin/overview', null, adminTok); ok('kpi users=' + o.kpi.users + ' bookings=' + o.kpi.bookings + ' revenue=' + o.kpi.revenue);
    await call('GET', 'admin/users', null, adminTok);
    await call('GET', 'admin/vehicles', null, adminTok);
    await call('GET', 'admin/routes', null, adminTok);
    await call('GET', 'admin/tariffs', null, adminTok);
    await call('GET', 'admin/operators', null, adminTok);
    await call('GET', 'admin/trips', null, adminTok); ok('admin lists reachable');
  }); 

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
