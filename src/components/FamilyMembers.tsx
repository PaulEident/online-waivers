"use client";

import { useState } from "react";

export interface FamilyMember {
  firstName: string;
  lastName: string;
  age: string;
  relationship: string;
  relationshipOther: string;
}

interface FamilyMembersProps {
  members: FamilyMember[];
  onChange: (members: FamilyMember[]) => void;
}

export default function FamilyMembers({ members, onChange }: FamilyMembersProps) {
  const addMember = () => {
    onChange([...members, { firstName: "", lastName: "", age: "", relationship: "Parent", relationshipOther: "" }]);
  };

  const removeMember = (index: number) => {
    onChange(members.filter((_, i) => i !== index));
  };

  const updateMember = (index: number, field: keyof FamilyMember, value: string) => {
    const updated = members.map((m, i) =>
      i === index ? { ...m, [field]: value } : m
    );
    onChange(updated);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <label className="block text-sm font-semibold text-gray-700">
          Family Members (Children Under 18)
        </label>
        <button
          type="button"
          onClick={addMember}
          className="inline-flex items-center px-3 py-1.5 bg-brand text-white text-sm font-medium rounded-md hover:bg-brand-hover transition-colors"
        >
          <svg className="w-4 h-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Child
        </button>
      </div>

      {members.length === 0 && (
        <p className="text-sm text-gray-500 italic">
          No family members added. Click &quot;Add Child&quot; to include children under 18 on this waiver.
        </p>
      )}

      {members.map((member, index) => (
        <div
          key={index}
          className="p-4 bg-gray-50 border border-gray-200 rounded-lg space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-gray-600">
              Child #{index + 1}
            </span>
            <button
              type="button"
              onClick={() => removeMember(index)}
              className="text-red-500 hover:text-red-700 text-sm font-medium"
            >
              Remove
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor={`fm-${index}-firstName`} className="block text-xs text-gray-500 mb-1">
                First Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                id={`fm-${index}-firstName`}
                value={member.firstName}
                onChange={(e) => updateMember(index, "firstName", e.target.value)}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:ring-2 focus:ring-brand focus:border-brand"
                placeholder="First name"
              />
            </div>
            <div>
              <label htmlFor={`fm-${index}-lastName`} className="block text-xs text-gray-500 mb-1">
                Last Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                id={`fm-${index}-lastName`}
                value={member.lastName}
                onChange={(e) => updateMember(index, "lastName", e.target.value)}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:ring-2 focus:ring-brand focus:border-brand"
                placeholder="Last name"
              />
            </div>
            <div>
              <label htmlFor={`fm-${index}-age`} className="block text-xs text-gray-500 mb-1">
                Age <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                id={`fm-${index}-age`}
                value={member.age}
                onChange={(e) => updateMember(index, "age", e.target.value)}
                required
                min="0"
                max="17"
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:ring-2 focus:ring-brand focus:border-brand"
                placeholder="Age"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`fm-${index}-relationship`} className="block text-xs text-gray-500 mb-1">
                Your Relationship <span className="text-red-500">*</span>
              </label>
              <select
                id={`fm-${index}-relationship`}
                value={member.relationship}
                onChange={(e) => updateMember(index, "relationship", e.target.value)}
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:ring-2 focus:ring-brand focus:border-brand bg-white"
              >
                <option value="Parent">Parent</option>
                <option value="Legal Guardian">Legal Guardian</option>
                <option value="Other">Other</option>
              </select>
            </div>
            {member.relationship === "Other" && (
              <div>
                <label htmlFor={`fm-${index}-relationshipOther`} className="block text-xs text-gray-500 mb-1">
                  Specify Relationship <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  id={`fm-${index}-relationshipOther`}
                value={member.relationshipOther}
                  onChange={(e) => updateMember(index, "relationshipOther", e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:ring-2 focus:ring-brand focus:border-brand"
                  placeholder="e.g., Grandparent, Step-parent"
                />
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
