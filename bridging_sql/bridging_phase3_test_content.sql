-- bridging_phase3_test_content.sql  (BRIDGING project only, OPTIONAL, for testing)
-- Adds practice content marked TEST for GRADE 7: today's quests (Mathematics: Easy, Intermediate, Difficult; Science: Easy) and a weekly pre-test open for 7 days.
-- Run it again on another day to get quests for that day (it first removes the old TEST content and the answers given to it).
-- Every Grade 7 student can see it, on the preview and on the live site. Remove it with bridging_phase3_remove_test_content.sql before real students use the app.
begin;

do $$ begin
  if to_regclass('public.scholars') is not null then raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database.'; end if;
  if to_regclass('public.bridging_quiz_attempts') is null then raise exception 'STOPPED, nothing changed: run bridging_phase3_setup.sql first.'; end if;
end $$;

delete from public.bridging_quiz_attempts where set_id in (select id from public.bridging_sets where set_label = 'TEST quest' or title = 'TEST weekly pre-test');
delete from public.bridging_sets where set_label = 'TEST quest' or title = 'TEST weekly pre-test';
delete from public.bridging_questions where topic_id in (select id from public.bridging_topics where name = 'TEST practice');
delete from public.bridging_topics where name = 'TEST practice';

do $$
declare
  r record; v_topic uuid; v_q uuid; v_set uuid; v_test uuid; v_position integer := 0;
  v_today date := (now() at time zone 'Asia/Manila')::date;
begin
  insert into public.bridging_sets (kind, level, test_type, title, opens_at, closes_at, status)
  values ('test', 'g7', 'weekly_pre', 'TEST weekly pre-test', now(), now() + interval '7 days', 'published') returning id into v_test;
  for r in select * from (values
    ('math', 'easy', 1, 'TEST: What is 7 + 8?', '13', '15', '16', 'B', '7 + 8 = 15. Count 8 more from 7.'),
    ('math', 'easy', 2, 'TEST: What is -3 + 5?', '-8', '-2', '2', 'C', 'Start at -3 and move 5 steps to the right: you land on 2.'),
    ('math', 'intermediate', 1, 'TEST: What is 12 x 12?', '124', '144', '154', 'B', '12 x 12 = 144.'),
    ('math', 'intermediate', 2, 'TEST: What is half of 96?', '48', '46', '58', 'A', '96 / 2 = 48.'),
    ('math', 'difficult', 1, 'TEST: If 3x + 4 = 19, what is x?', '3', '5', '7', 'B', 'Take 4 from both sides: 3x = 15. Divide by 3: x = 5.'),
    ('science', 'easy', 1, 'TEST: Which part of a plant takes in water?', 'Leaf', 'Flower', 'Root', 'C', 'Roots take in water and minerals from the soil.'),
    ('science', 'easy', 2, 'TEST: What do we call water turning into vapor?', 'Evaporation', 'Freezing', 'Melting', 'A', 'Heating water makes it evaporate.')
  ) as t(subject, tier, n, body, a, b, c, correct, explanation)
  loop
    select id into v_topic from public.bridging_topics where subject_key = r.subject and level = 'g7' and name = 'TEST practice';
    if v_topic is null then insert into public.bridging_topics (subject_key, level, name) values (r.subject, 'g7', 'TEST practice') returning id into v_topic; end if;
    insert into public.bridging_questions (subject_key, level, topic_id, tier, status) values (r.subject, 'g7', v_topic, r.tier, 'published') returning id into v_q;
    insert into public.bridging_question_versions (question_id, version, body, choices, correct, explanation, created_by_name)
    values (v_q, 1, r.body, jsonb_build_array(jsonb_build_object('key', 'A', 'text', r.a), jsonb_build_object('key', 'B', 'text', r.b), jsonb_build_object('key', 'C', 'text', r.c)), r.correct, r.explanation, 'TEST content');
    select id into v_set from public.bridging_sets where kind = 'quest' and subject_key = r.subject and level = 'g7' and tier = r.tier and set_label = 'TEST quest';
    if v_set is null then
      insert into public.bridging_sets (kind, subject_key, level, tier, set_label, opens_at, closes_at, status)
      values ('quest', r.subject, 'g7', r.tier, 'TEST quest', v_today::timestamp at time zone 'Asia/Manila', (v_today + 1)::timestamp at time zone 'Asia/Manila', 'published') returning id into v_set;
    end if;
    insert into public.bridging_set_items (set_id, question_id, position) values (v_set, v_q, r.n);
    v_position := v_position + 1;
    insert into public.bridging_set_items (set_id, question_id, position) values (v_test, v_q, v_position);
  end loop;
end $$;

commit;
