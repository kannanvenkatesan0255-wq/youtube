/**
 * VidTube Exclusive Premium Courses Catalog (/courses)
 * Backend-verified tier access for Silver/Gold educational series
 */
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap, Lock, Unlock, Loader2, Play, Crown } from 'lucide-react';
import membershipService from '../services/membershipService';

export const CoursesPage = () => {
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [detailError, setDetailError] = useState('');

  useEffect(() => {
    membershipService
      .getCourses()
      .then((res) => {
        const data = res.data?.data || res.data;
        setCourses(data?.courses || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleOpenCourse = async (courseId) => {
    setDetailError('');
    try {
      const res = await membershipService.getCourseDetail(courseId);
      setSelectedCourse(res.data?.data || res.data);
    } catch (err) {
      setSelectedCourse(null);
      setDetailError(
        err?.response?.data?.message || 'Upgrade your membership to unlock this course.'
      );
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2.5">
            <GraduationCap className="w-6 h-6 text-blue-600" />
            <span>Exclusive Premium Courses</span>
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            Structured creator learning tracks gated cleanly by subscription tier on the server.
          </p>
        </div>
        <Link
          to="/plans"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold self-start"
        >
          <Crown className="w-4 h-4" />
          <span>View Plans</span>
        </Link>
      </div>

      {detailError && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs sm:text-sm text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
          <span>{detailError}</span>
          <Link
            to="/plans"
            className="px-3 py-1.5 rounded-full bg-blue-600 text-white text-xs font-semibold flex-shrink-0"
          >
            Upgrade Plan
          </Link>
        </div>
      )}

      {selectedCourse && (
        <div className="p-5 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-blue-500/40 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">{selectedCourse.course?.title}</h2>
            <button
              type="button"
              onClick={() => setSelectedCourse(null)}
              className="text-xs text-neutral-500 hover:underline"
            >
              Close Syllabus
            </button>
          </div>
          <p className="text-xs text-neutral-500">{selectedCourse.course?.description}</p>
          <div className="space-y-2 pt-2">
            {(selectedCourse.videos || []).map((v, i) => (
              <Link
                key={v._id}
                to={`/watch/${v._id}`}
                className="flex items-center justify-between p-3 rounded-xl bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition text-xs font-semibold"
              >
                <span className="flex items-center gap-2">
                  <Play className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    Lesson {i + 1}: {v.title}
                  </span>
                </span>
                <span className="uppercase text-neutral-400">{v.resolution || '720p'}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        </div>
      ) : courses.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 text-center space-y-2">
          <GraduationCap className="w-10 h-10 text-neutral-400 mx-auto" />
          <p className="text-sm font-semibold">No premium courses published yet.</p>
          <p className="text-xs text-neutral-500">
            Authorized Silver and Gold creators can publish structured courses via `/api/courses`.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {courses.map((course) => (
            <div
              key={course._id}
              className="p-5 rounded-2xl bg-white dark:bg-[#1f1f1f] border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-purple-500/10 text-purple-600 dark:text-purple-400">
                    Requires {course.requiredTier}
                  </span>
                  {course.hasAccess ? (
                    <Unlock className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Lock className="w-4 h-4 text-amber-500" />
                  )}
                </div>
                <h3 className="text-base font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                  {course.title}
                </h3>
                <p className="text-xs text-neutral-500 line-clamp-2">{course.description}</p>
                <p className="text-[11px] text-neutral-400">
                  {course.videoCount} lessons • ~{course.estimatedDurationMinutes} mins
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenCourse(course._id)}
                className={`w-full py-2 rounded-full text-xs font-semibold transition ${
                  course.hasAccess
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200'
                }`}
              >
                {course.hasAccess ? 'Open Course Lessons' : 'Unlock with Membership'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default CoursesPage;
