const db = require('./database');
const { randomUUID } = require('node:crypto');

function currentUserId(req) {
  const id = req.session?.userId;
  if (!id) return null;
  return db.prepare('SELECT id FROM users WHERE id = ?').get(id)?.id ?? null;
}

function savePlan(userId, input, plan) {
  const id = randomUUID();
  const title = input.room + ' renovation';
  db.prepare(`INSERT INTO renovation_plans
    (id,user_id,title,room_type,length,width,room_condition,description,preferred_style,budget,generated_plan)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, userId, title, input.room, input.length, input.width,
    input.condition, input.description, input.style, input.budgetEGP, JSON.stringify(plan));
  return { ...plan, planId: id, saved: true, title };
}

function listPlans(userId) {
  return db.prepare(`SELECT id,title,room_type AS room,created_at AS createdAt,
    (SELECT count(*) FROM renovation_images WHERE plan_id = p.id) AS imageCount
    FROM renovation_plans p WHERE user_id = ? ORDER BY rowid DESC LIMIT 200`).all(userId);
}

function ownedPlan(userId, id) {
  return db.prepare('SELECT * FROM renovation_plans WHERE id = ? AND user_id = ?').get(id, userId);
}

function imageValue(row) {
  return { index: row.concept_index, image: `data:${row.mime_type};base64,${Buffer.from(row.image_data).toString('base64')}`, model: row.model };
}

function getImage(userId, id, index) {
  const row = db.prepare(`SELECT i.* FROM renovation_images i JOIN renovation_plans p ON p.id=i.plan_id
    WHERE p.id=? AND p.user_id=? AND i.concept_index=?`).get(id, userId, index);
  return row ? imageValue(row) : null;
}

function getPlan(userId, id) {
  const row = ownedPlan(userId, id);
  if (!row) return null;
  const images = db.prepare('SELECT * FROM renovation_images WHERE plan_id = ? ORDER BY concept_index').all(id).map(imageValue);
  return {
    plan: { ...JSON.parse(row.generated_plan), planId: row.id, saved: true, title: row.title },
    input: { room: row.room_type, length: row.length, width: row.width, condition: row.room_condition, description: row.description, style: row.preferred_style, budget: row.budget },
    images,
  };
}

function renamePlan(userId, id, title) {
  return db.prepare('UPDATE renovation_plans SET title = ? WHERE id = ? AND user_id = ?').run(title, id, userId).changes > 0;
}

function deletePlan(userId, id) {
  return db.prepare('DELETE FROM renovation_plans WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

function saveImage(userId, id, index, result) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(result.image || '');
  if (!match) throw new Error('Invalid generated image data');
  const data = Buffer.from(match[2], 'base64');
  if (!data.length || data.length > 8 * 1024 * 1024) throw new Error('Invalid generated image size');
  // Ownership is checked again inside the write, in case the plan was deleted during generation.
  const write = db.prepare(`INSERT INTO renovation_images (plan_id,concept_index,mime_type,image_data,model)
    SELECT id,?,?,?,? FROM renovation_plans WHERE id=? AND user_id=?
    ON CONFLICT(plan_id,concept_index) DO NOTHING`).run(index, match[1], data, result.model, id, userId);
  if (write.changes === 0) {
    const existing = getImage(userId, id, index);
    if (existing) return existing;
    throw new Error('Plan no longer exists');
  }
  return { ...result, index };
}

module.exports = { currentUserId, savePlan, listPlans, ownedPlan, getPlan, renamePlan, deletePlan, getImage, saveImage };
