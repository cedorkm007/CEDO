-- bridging_phase3_remove_test_content.sql  (BRIDGING project only)
-- Removes the TEST quests, test and questions added by bridging_phase3_test_content.sql, and the answers students gave to them. Nothing else is touched.
begin;
delete from public.bridging_quiz_attempts where set_id in (select id from public.bridging_sets where set_label = 'TEST quest' or title = 'TEST weekly pre-test');
delete from public.bridging_sets where set_label = 'TEST quest' or title = 'TEST weekly pre-test';
delete from public.bridging_questions where topic_id in (select id from public.bridging_topics where name = 'TEST practice');
delete from public.bridging_topics where name = 'TEST practice';
commit;
